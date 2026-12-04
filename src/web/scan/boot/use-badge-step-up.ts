import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import {
  type BadgeFlow,
  type BadgeFlowDeps,
  type BadgeResult,
  openBadgeFlow,
} from '../input/badge-flow.ts';
import type { InputClaims } from '../input/claim.ts';
import { overrideRefusal } from '../result/use-badge-override.ts';
import { badgeClock } from './use-badge-input.ts';
import { type BadgeLine, SHAKE_MS } from './use-badge-sign-in.ts';

/** `listen`: no badge in the session yet, so the badge comes first. `pin`: the badge PIN alone. */
export type StepUpView = 'idle' | 'listen' | 'pin';

export interface BadgeStepUpState {
  view: StepUpView;
  checking: boolean;
  line: BadgeLine | null;
  shake: number;
}

export interface BadgeStepUp extends BadgeStepUpState {
  open(): void;
  close(): void;
  submitPin(pin: string): void;
}

export interface BadgeStepUpDeps {
  api: BadgeFlowDeps['api'];
  claims: InputClaims;
  /** True when the person signed in with a badge: the PIN alone raises the level. */
  hasBadge: boolean;
  /** The raised session; the capsule's High pill follows `staff.assurance.stepLevel`. */
  onSession: (session: ScanSession) => void;
}

const IDLE: BadgeStepUpState = { view: 'idle', checking: false, line: null, shake: 0 };

/** "Needs High. Enter your badge PIN." over the sign-in's keypad (D12); every end wipes the PIN. */
export function useBadgeStepUp(d: BadgeStepUpDeps): BadgeStepUp {
  const [state, setState] = useState<BadgeStepUpState>(IDLE);
  const flow = useRef<BadgeFlow | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef(true);
  const deps = useRef(d);
  deps.current = d;
  const patch = useCallback((next: Partial<BadgeStepUpState>) => {
    if (live.current) setState((s) => ({ ...s, ...next }));
  }, []);

  const settleRef = useRef<(r: BadgeResult) => void>(() => undefined);
  const open = useCallback(() => {
    flow.current?.cancel();
    const first = deps.current.hasBadge ? 'pin' : 'listen';
    patch({ view: first, checking: false, line: null });
    flow.current = openBadgeFlow(
      { api: deps.current.api, claims: deps.current.claims, clock: badgeClock },
      { kind: 'step_up' },
      {
        step: (step) => {
          if (step === 'pin') return patch({ view: 'pin', checking: false });
          patch({ checking: step === 'checking' });
        },
        notice: (why) => {
          if (why === 'not_badge') patch({ line: { tone: 'warn', text: COPY.notBadge } });
        },
        result: (r) => {
          flow.current = null;
          settleRef.current(r);
        },
      },
    );
  }, [patch]);

  settleRef.current = (r: BadgeResult) => {
    if (r.kind === 'cancelled') return;
    if (r.kind === 'session') {
      deps.current.onSession(r.session);
      return patch(IDLE);
    }
    if (r.kind === 'network')
      return patch({ checking: false, line: { tone: 'bad', text: COPY.needsConnection } });
    if (r.kind !== 'refused') return patch(IDLE);
    if (r.code === 'PIN_INVALID') {
      setState((s) => ({ ...s, checking: false, shake: s.shake + 1 }));
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        if (!live.current) return;
        open();
        patch({ line: { tone: 'bad', text: COPY.wrongPin } });
      }, SHAKE_MS);
      return;
    }
    patch({ checking: false, line: overrideRefusal(r.code) });
  };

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
    patch(IDLE);
  }, [patch]);
  const submitPin = useCallback((pin: string) => flow.current?.submitPin(pin), []);
  return { ...state, open, close, submitPin };
}
