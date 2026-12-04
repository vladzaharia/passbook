import { useCallback, useEffect, useRef, useState } from 'react';
import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import type { ScanApi } from '../api/scan-api.ts';
import {
  type BadgeFlow,
  type BadgeNotice,
  type BadgeResult,
  type BadgeStep,
  openBadgeFlow,
} from '../input/badge-flow.ts';
import type { InputClaims } from '../input/claim.ts';
import { badgeClock } from './use-badge-input.ts';

/** `choose`: the sheet. `listen` and `pin`: the trays. `signed`, `refused`, `locked`: the stage. */
export type SignInView = 'choose' | 'listen' | 'pin' | 'signed' | 'refused' | 'locked';

/** One note line in the tray or on the sheet: `warn` is gold, `bad` is red. */
export interface BadgeLine {
  tone: 'warn' | 'bad';
  text: string;
}

/** How long "Signed in" holds before the session takes over, and the dots shake before the tray. */
export const SIGNED_HOLD_MS = 1200;
export const SHAKE_MS = 420;

/** A lock without `retryAfter` lasts this long; never less than a second. */
const LOCK_MS = 60_000;
const lockMs = (retryAfterMs?: number) =>
  retryAfterMs === undefined ? LOCK_MS : Math.max(1000, retryAfterMs);

export interface BadgeSignInState {
  view: SignInView;
  step: BadgeStep;
  line: BadgeLine | null;
  /** Bumped on a wrong PIN: the dots shake. */
  shake: number;
  /** When the server's PIN challenge ends: the challenge bar drains to here. */
  until: number;
  /** While `locked`, when the lock ends. */
  lockUntil: number;
  signed: ScanSession | null;
}

const IDLE: BadgeSignInState = {
  view: 'choose',
  step: 'listening',
  line: null,
  shake: 0,
  until: 0,
  lockUntil: 0,
  signed: null,
};

/**
 * The line a refusal leaves in the tray, or null when it ends on the stage. The server has no stable
 * code for an expired or out-of-window rolling code (BL12 folds it into BADGE_NOT_ACCEPTED), so those
 * end on the generic refusal.
 */
export function refusalLine(code: string): BadgeLine | null {
  if (code === 'BADGE_CODE_USED') return { tone: 'warn', text: COPY.codeUsed };
  if (code === 'PIN_INVALID') return { tone: 'bad', text: COPY.wrongPin };
  return null;
}

/**
 * Badge sign-in over BL16's flow. A flow is open only while a tray is: every result ends it, so a
 * wrong PIN, a used or expired code and a stale challenge reopen listening with a line.
 */
export function useBadgeSignIn(
  api: ScanApi,
  claims: InputClaims,
  refetch: () => Promise<void>,
  initial: Partial<BadgeSignInState> = {},
) {
  const [state, setState] = useState<BadgeSignInState>({ ...IDLE, ...initial });
  const flow = useRef<BadgeFlow | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef(true);
  const patch = useCallback((next: Partial<BadgeSignInState>) => {
    if (live.current) setState((s) => ({ ...s, ...next }));
  }, []);
  const later = useCallback((ms: number, fn: () => void) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      if (live.current) fn();
    }, ms);
  }, []);

  // The latest `settle`: a flow's result is read through this ref, so `open` stays stable.
  const settleRef = useRef<(result: BadgeResult) => void>(() => undefined);
  const open = useCallback(
    (line: BadgeLine | null = null) => {
      flow.current?.cancel();
      patch({ view: 'listen', step: 'listening', line, signed: null, shake: 0 });
      const ui = {
        step: (step: BadgeStep, _summary?: unknown, until?: number) =>
          patch(
            step === 'pin'
              ? { step, view: 'pin', until: until ?? badgeClock.now() + BADGE_LIMITS.challengeMs }
              : { step },
          ),
        notice: (why: BadgeNotice) => {
          if (why === 'not_badge') patch({ line: { tone: 'warn', text: COPY.notBadge } });
        },
        result: (result: BadgeResult) => {
          flow.current = null;
          settleRef.current(result);
        },
      };
      flow.current = openBadgeFlow({ api, claims, clock: badgeClock }, { kind: 'sign_in' }, ui);
    },
    [api, claims, patch],
  );

  function settle(result: BadgeResult) {
    switch (result.kind) {
      case 'cancelled':
        return;
      case 'timeout':
        return patch({ view: 'choose', line: null });
      case 'network':
        return patch({ view: 'choose', line: { tone: 'bad', text: COPY.needsConnection } });
      case 'grant':
        return patch({ view: 'choose', line: null });
      case 'session':
        patch({ view: 'signed', signed: result.session, line: null });
        return later(SIGNED_HOLD_MS, () => void refetch());
      case 'refused':
        return refused(result.code, result.retryAfterMs);
    }
  }

  function refused(code: string, retryAfterMs?: number) {
    if (code === 'PIN_INVALID') {
      setState((s) => ({ ...s, step: 'pin', shake: s.shake + 1 }));
      return later(SHAKE_MS, () => open(refusalLine(code)));
    }
    const line = refusalLine(code);
    if (line) return open(line);
    if (code === 'BADGE_CHALLENGE_INVALID') return open();
    if (code === 'PIN_LOCKED' || code === 'RATE_LIMITED') {
      const ms = lockMs(retryAfterMs);
      patch({ view: 'locked', lockUntil: badgeClock.now() + ms, line: null });
      return later(ms, () => patch({ view: 'choose', line: null }));
    }
    if (code === 'INPUT_BUSY') return patch({ view: 'choose', line: null });
    patch({ view: 'refused', line: { tone: 'bad', text: COPY.cantSignIn } });
  }

  settleRef.current = settle;

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (timer.current) clearTimeout(timer.current);
      flow.current?.cancel();
      flow.current = null;
    };
  }, []);

  const close = useCallback(() => {
    flow.current?.cancel();
    flow.current = null;
    patch({ view: 'choose', line: null });
  }, [patch]);

  const submitPin = useCallback((pin: string) => flow.current?.submitPin(pin), []);

  /** The camera cannot open: Name and PIN when it meets the level, else the refusal. */
  const cameraLost = useCallback(
    (toName: (() => void) | undefined) => {
      flow.current?.cancel();
      flow.current = null;
      if (toName) return toName();
      patch({ view: 'refused', line: { tone: 'bad', text: COPY.cantSignIn } });
    },
    [patch],
  );

  return { ...state, open: () => open(), close, submitPin, cameraLost };
}
