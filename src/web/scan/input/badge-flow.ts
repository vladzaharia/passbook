/**
 * One sign-in, step-up or override by badge, from the sheet opening to its result (design §6, D5).
 *
 * The flow holds the input while it is open, sends a read once, and keeps the read, the challenge
 * and the timers only in this closure. Every end (success, refusal, network error, cancel, timeout)
 * wipes them, aborts what is in flight and releases the input before the result is reported, so no
 * screen state, store, queue or log ever holds a credential. A read is never queued offline and
 * never resent; the person presents the badge again. The PIN is an argument, never a field.
 */
import type { z } from 'zod';
import type {
  BadgeRead,
  OverrideStartSchema,
  OverrideSummarySchema,
} from '../../../shared/contracts/scan-badges.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { ScanApiError } from '../api/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { BadgePinRequired } from '../api/scan-api-badge.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { InputClaims } from './claim.ts';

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

export interface BadgeUi {
  step(step: BadgeStep, summary?: z.infer<typeof OverrideSummarySchema>): void;
  /** The one end of the flow. The input is released and every read, challenge and PIN is gone. */
  result(result: BadgeResult): void;
  /** A read that is not a badge (lookup row, own link, portal code). The sheet stays open. */
  notBadge?(): void;
}

export interface BadgeFlowDeps {
  api: Pick<
    ScanApi,
    'badgeSignIn' | 'badgePin' | 'staffStepUp' | 'overrideStart' | 'overrideConfirm'
  >;
  claims: InputClaims;
  clock: Pick<ClockPort, 'now' | 'setTimeout' | 'clearTimeout'>;
}

export interface BadgeFlow {
  /** The personal PIN: after `step: 'pin'`, or alone for a step-up. Never kept. */
  submitPin(pin: string): void;
  /** Close, unmount: ends the flow as `cancelled`. */
  cancel(): void;
}

export function openBadgeFlow(deps: BadgeFlowDeps, purpose: BadgePurpose, ui: BadgeUi): BadgeFlow {
  const { api, clock } = deps;
  let step: BadgeStep = purpose.kind === 'override' ? 'starting' : 'listening';
  let done = false;
  // The only places a credential lives, all wiped in `finish`.
  let read: BadgeRead | undefined;
  let challenge: string | undefined;
  let timer: ReturnType<ClockPort['setTimeout']> | undefined;
  const ctl = new AbortController();

  const finish = (result: BadgeResult) => {
    if (done) return;
    done = true;
    read = undefined;
    challenge = undefined;
    if (timer !== undefined) clock.clearTimeout(timer);
    timer = undefined;
    ctl.abort();
    release?.();
    ui.result(result);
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
  const expireAt = (at: number) => {
    if (timer !== undefined) clock.clearTimeout(timer);
    timer = clock.setTimeout(() => finish({ kind: 'timeout' }), Math.max(0, at - clock.now()));
  };
  const setStep = (next: BadgeStep, summary?: z.infer<typeof OverrideSummarySchema>) => {
    step = next;
    ui.step(next, summary);
  };
  const call = { signal: ctl.signal };

  const send = async (pin: string | undefined) => {
    setStep('checking');
    try {
      if (purpose.kind === 'sign_in') {
        const session =
          challenge !== undefined && pin !== undefined
            ? await api.badgePin({ challenge, pin }, call)
            : read
              ? await api.badgeSignIn({ read }, call)
              : undefined;
        if (session) return finish({ kind: 'session', session });
      } else if (purpose.kind === 'step_up') {
        const body = read ? { read, ...(pin !== undefined ? { pin } : {}) } : { pin: pin ?? '' };
        return finish({ kind: 'session', session: await api.staffStepUp(body, call) });
      } else if (challenge !== undefined && read) {
        const grant = await api.overrideConfirm(
          challenge,
          { read, ...(pin !== undefined ? { pin } : {}) },
          call,
        );
        return finish({ kind: 'grant', overrideId: grant.overrideId, expiresAt: grant.expiresAt });
      }
    } catch (e) {
      if (done) return;
      if (e instanceof BadgePinRequired && pin === undefined) {
        // Sign-in turns the read into a challenge; the others keep the read for the PIN.
        if (purpose.kind === 'sign_in') {
          challenge = e.challenge;
          read = undefined;
        }
        expireAt(e.expiresAt);
        return setStep('pin');
      }
      return finish(failed(e));
    }
    finish({ kind: 'network' });
  };

  const release = deps.claims.acquire('badge', {
    read(next) {
      if (done || step !== 'listening') return;
      read = next;
      void send(undefined);
    },
    refused: () => {
      if (!done && step === 'listening') ui.notBadge?.();
    },
  });
  if (!release) {
    done = true;
    ui.result({ kind: 'refused', code: 'INPUT_BUSY', status: 0 });
    return { submitPin: () => undefined, cancel: () => undefined };
  }

  if (purpose.kind === 'override') {
    api
      .overrideStart(purpose.start, call)
      .then((started) => {
        if (done) return;
        challenge = started.challenge;
        expireAt(started.expiresAt);
        setStep('listening', started.summary);
      })
      .catch((e) => {
        if (!done) finish(failed(e));
      });
  }

  return {
    submitPin(pin) {
      if (done) return;
      if (step === 'pin' || (step === 'listening' && purpose.kind === 'step_up')) void send(pin);
    },
    cancel: () => finish({ kind: 'cancelled' }),
  };
}
