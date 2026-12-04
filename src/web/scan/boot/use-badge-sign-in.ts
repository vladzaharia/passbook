import { useCallback, useEffect, useRef, useState } from 'react';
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

/** The server sends no expiry code yet; these are the names BL12 may use (client-side mapping). */
const EXPIRED = new Set(['BADGE_CODE_EXPIRED', 'ROLLING_EXPIRED', 'CODE_EXPIRED']);

export interface BadgeSignInState {
  view: SignInView;
  step: BadgeStep;
  line: BadgeLine | null;
  /** Bumped on a wrong PIN: the dots shake. */
  shake: number;
  /** When the PIN step began: the 60 s challenge bar counts from here. */
  pinAt: number;
  signed: ScanSession | null;
}

const IDLE: BadgeSignInState = {
  view: 'choose',
  step: 'listening',
  line: null,
  shake: 0,
  pinAt: 0,
  signed: null,
};

/** The line a refusal leaves in the tray, or null when it ends on the stage. */
export function refusalLine(code: string, misses: number): BadgeLine | null {
  if (code === 'BADGE_CODE_USED') return { tone: 'warn', text: COPY.codeUsed };
  if (EXPIRED.has(code)) {
    const text = misses > 1 ? `${COPY.codeExpired} ${COPY.codeExpiredClock}` : COPY.codeExpired;
    return { tone: 'warn', text };
  }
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
  const misses = useRef(0);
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
      patch({ view: 'listen', step: 'listening', line, signed: null });
      const ui = {
        step: (step: BadgeStep) =>
          patch(step === 'pin' ? { step, view: 'pin', pinAt: badgeClock.now() } : { step }),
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
        misses.current = 0;
        patch({ view: 'signed', signed: result.session, line: null });
        return later(SIGNED_HOLD_MS, () => void refetch());
      case 'refused':
        return refused(result.code);
    }
  }

  function refused(code: string) {
    if (EXPIRED.has(code)) misses.current += 1;
    if (code === 'PIN_INVALID') {
      setState((s) => ({ ...s, step: 'pin', shake: s.shake + 1 }));
      return later(SHAKE_MS, () => open(refusalLine(code, misses.current)));
    }
    const line = refusalLine(code, misses.current);
    if (line) return open(line);
    if (code === 'BADGE_CHALLENGE_INVALID') return open();
    if (code === 'PIN_LOCKED' || code === 'RATE_LIMITED')
      return patch({ view: 'locked', line: { tone: 'bad', text: COPY.pinLocked } });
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

  return { ...state, open: () => open(), close, submitPin };
}
