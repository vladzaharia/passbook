/**
 * One sign-in, step-up or override by badge, from the sheet opening to its result (design §6, D5).
 *
 * The flow holds the input while it is open, sends a read once, and keeps the read, the challenge
 * and the timers only in this closure. A 401 that asks for a PIN turns the read into a challenge:
 * the read is wiped at once and the PIN goes with `{challenge, pin}`; the read is never resent.
 * Every end (success, refusal, network error, cancel, timeout, reset) wipes everything, aborts what
 * is in flight and releases the input before the result is reported. A claim cannot outlive its
 * sheet: listening times out, the runtime resets claims, and no screen callback can strand the flow.
 * A read is never queued offline and never resent; the person presents the badge again.
 *
 * Screens: the PIN field must carry `data-secret-input` (the wedge source then never takes a quick
 * PIN for a scan), keep the PIN in local state and clear it at `result`.
 */
import type { z } from 'zod';
import {
  BADGE_LIMITS,
  type BadgeRead,
  type OverrideStartSchema,
  type OverrideSummarySchema,
} from '../../../shared/contracts/scan-badges.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { ScanApiError } from '../api/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { BadgePinRequired } from '../api/scan-api-badge.ts';
import { serverNow } from '../api/server-clock.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { InputClaims } from './claim.ts';

/** A sheet that is open and idle for this long ends as `timeout`. */
export const BADGE_LISTEN_MS = 60_000;

export type BadgePurpose =
  | { kind: 'sign_in' }
  | { kind: 'step_up' }
  | { kind: 'override'; start: z.infer<typeof OverrideStartSchema> };

/** `starting`: the override summary is being fetched. `pin`: the read is good and a PIN is next. */
export type BadgeStep = 'starting' | 'listening' | 'checking' | 'pin';

export type BadgeResult =
  | { kind: 'session'; session: ScanSession }
  | { kind: 'grant'; overrideId: string; expiresAt: number }
  | { kind: 'refused'; code: string; status: number; retryAfterMs?: number }
  | { kind: 'network' }
  | { kind: 'timeout' }
  | { kind: 'cancelled' };

/** `not_badge`: a read that cannot be one here. `busy`: a read arrived while one is being checked. */
export type BadgeNotice = 'not_badge' | 'busy' | 'wrong_pin';

export interface BadgeUi {
  /** `until`: when the server's challenge ends (clock ms), capped at its limit: on `pin` and with the override summary. */
  step(step: BadgeStep, summary?: z.infer<typeof OverrideSummarySchema>, until?: number): void;
  /** The one end of the flow. The input is released and every read, challenge and PIN is gone. */
  result(result: BadgeResult): void;
  /** A claimed read was refused or swallowed: say so. The sheet stays open. */
  notice?(why: BadgeNotice): void;
  /**
   * A wrong PIN keeps the flow open on the same challenge and reports `wrong_pin`; the server
   * ends it (a spent challenge, a lock) with a refusal.
   */
  retryPin?: boolean;
}

export interface BadgeFlowDeps {
  api: Pick<
    ScanApi,
    'badgeSignIn' | 'badgePin' | 'staffStepUp' | 'overrideStart' | 'overrideConfirm'
  >;
  claims: InputClaims;
  clock: Pick<ClockPort, 'now' | 'setTimeout' | 'clearTimeout'>;
  /** The server's clock, for the deadlines it sets; the device clock only times the timers. */
  serverNow?: () => number;
}

export interface BadgeFlow {
  /** The personal PIN: after `step: 'pin'`, or alone for a step-up. Never kept. */
  submitPin(pin: string): void;
  /** Close, unmount: ends the flow as `cancelled`. */
  cancel(): void;
  /** Test only: which credentials and timers are still held. All false once the flow ended. */
  held(): { read: boolean; challenge: boolean; timer: boolean };
}

/** A screen callback may throw: it must never strand the claim or the flow. */
function quietly(fn: () => void, at: string): void {
  try {
    fn();
  } catch {
    // Code only: the error may carry a screen's state.
    // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
    console.error('scan.badge_ui_failed', { at });
  }
}

export function openBadgeFlow(deps: BadgeFlowDeps, purpose: BadgePurpose, ui: BadgeUi): BadgeFlow {
  const { api, clock } = deps;
  const serverClock = deps.serverNow ?? serverNow;
  let step: BadgeStep = purpose.kind === 'override' ? 'starting' : 'listening';
  let done = false;
  // The only places a credential lives, all wiped in `finish`.
  let read: BadgeRead | undefined;
  let pinChallenge: string | undefined;
  let overrideChallenge: string | undefined;
  let pinUntil: number | undefined;
  let timer: unknown;
  let release: (() => void) | null = null;
  const ctl = new AbortController();

  const finish = (result: BadgeResult) => {
    if (done) return;
    done = true;
    read = undefined;
    pinChallenge = undefined;
    overrideChallenge = undefined;
    if (timer !== undefined) clock.clearTimeout(timer);
    timer = undefined;
    ctl.abort();
    release?.();
    quietly(() => ui.result(result), 'result');
  };
  const failed = (e: unknown): BadgeResult =>
    e instanceof ScanApiError && e.code !== 'network'
      ? {
          kind: 'refused',
          code: e.code,
          status: e.status,
          ...(e.retryAfterMs !== undefined ? { retryAfterMs: e.retryAfterMs } : {}),
        }
      : { kind: 'network' };
  const expireIn = (ms: number) => {
    if (timer !== undefined) clock.clearTimeout(timer);
    timer = clock.setTimeout(() => finish({ kind: 'timeout' }), Math.max(0, ms));
  };
  const setStep = (
    next: BadgeStep,
    summary?: z.infer<typeof OverrideSummarySchema>,
    until?: number,
  ) => {
    step = next;
    quietly(() => ui.step(next, summary, until), 'step');
  };
  const call = { signal: ctl.signal };

  const send = async (pin: string | undefined) => {
    const challenge = pinChallenge;
    const before = step;
    try {
      const sentRead = read;
      setStep('checking');
      if (sentRead) {
        // The read leaves the flow with its one request.
        read = undefined;
        if (purpose.kind === 'sign_in')
          return finish({
            kind: 'session',
            session: await api.badgeSignIn({ read: sentRead }, call),
          });
        if (purpose.kind === 'step_up')
          return finish({
            kind: 'session',
            session: await api.staffStepUp({ read: sentRead }, call),
          });
        if (overrideChallenge !== undefined) {
          const grant = await api.overrideConfirm(overrideChallenge, { read: sentRead }, call);
          return finish({
            kind: 'grant',
            overrideId: grant.overrideId,
            expiresAt: grant.expiresAt,
          });
        }
      } else if (pin !== undefined) {
        if (challenge !== undefined) pinChallenge = undefined;
        if (purpose.kind === 'step_up')
          return finish({
            kind: 'session',
            session: await api.staffStepUp(challenge ? { challenge, pin } : { pin }, call),
          });
        if (challenge !== undefined && purpose.kind === 'sign_in')
          return finish({ kind: 'session', session: await api.badgePin({ challenge, pin }, call) });
        if (challenge !== undefined && overrideChallenge !== undefined) {
          const grant = await api.overrideConfirm(overrideChallenge, { challenge, pin }, call);
          return finish({
            kind: 'grant',
            overrideId: grant.overrideId,
            expiresAt: grant.expiresAt,
          });
        }
      }
    } catch (e) {
      if (done) return;
      if (
        ui.retryPin &&
        pin !== undefined &&
        e instanceof ScanApiError &&
        e.code === 'PIN_INVALID'
      ) {
        pinChallenge = challenge;
        setStep(before, undefined, pinUntil);
        return quietly(() => ui.notice?.('wrong_pin'), 'notice');
      }
      if (e instanceof BadgePinRequired && pin === undefined) {
        // Only the challenge survives; the read is already gone.
        pinChallenge = e.challenge;
        const left = Math.min(Math.max(0, e.expiresAt - serverClock()), BADGE_LIMITS.challengeMs);
        const until = clock.now() + left;
        expireIn(left);
        pinUntil = until;
        return setStep('pin', undefined, until);
      }
      return finish(failed(e));
    }
    finish({ kind: 'network' });
  };

  release = deps.claims.acquire('badge', {
    read(next) {
      if (done) return;
      if (step !== 'listening') return quietly(() => ui.notice?.('busy'), 'notice');
      read = next;
      void send(undefined);
    },
    refused: () => quietly(() => ui.notice?.('not_badge'), 'notice'),
    reset: () => finish({ kind: 'cancelled' }),
  });
  if (!release) {
    done = true;
    quietly(() => ui.result({ kind: 'refused', code: 'INPUT_BUSY', status: 0 }), 'result');
    return {
      submitPin: () => undefined,
      cancel: () => undefined,
      held: () => ({ read: false, challenge: false, timer: false }),
    };
  }
  expireIn(BADGE_LISTEN_MS);

  if (purpose.kind === 'override') {
    api
      .overrideStart(purpose.start, call)
      .then((started) => {
        if (done) return;
        overrideChallenge = started.challenge;
        const left = Math.min(
          Math.max(0, started.expiresAt - serverClock()),
          BADGE_LIMITS.overrideChallengeMs,
        );
        const until = clock.now() + left;
        expireIn(left);
        setStep('listening', started.summary, until);
      })
      .catch((e) => finish(failed(e)));
  }

  return {
    submitPin(pin) {
      if (done) return;
      if (step === 'pin' || (step === 'listening' && purpose.kind === 'step_up')) void send(pin);
    },
    cancel: () => finish({ kind: 'cancelled' }),
    held: () => ({
      read: read !== undefined,
      challenge: pinChallenge !== undefined || overrideChallenge !== undefined,
      timer: timer !== undefined,
    }),
  };
}
