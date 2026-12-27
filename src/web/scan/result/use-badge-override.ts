import { useCallback, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import type {
  OverrideStartSchema,
  OverrideSummarySchema,
} from '../../../shared/contracts/scan-badges.ts';
import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { BADGE_REASON_COPY, SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { badgeClock } from '../boot/use-badge-input.ts';
import { type BadgeLine, refusalLine } from '../boot/use-badge-sign-in.ts';
import {
  type BadgeFlow,
  type BadgeResult,
  type BadgeStep,
  openBadgeFlow,
} from '../input/badge-flow.ts';
import type { InputClaims } from '../input/claim.ts';

export type OverrideSummary = z.infer<typeof OverrideSummarySchema>;
export type OverrideStart = z.infer<typeof OverrideStartSchema>;

/** `idle`: the dock. `listen` and `pin`: the trays. `approved`: the receipt. `refused`: a line on the dock. */
export type OverrideView = 'idle' | 'listen' | 'pin' | 'approved' | 'refused';

export interface BadgeOverrideState {
  view: OverrideView;
  step: BadgeStep;
  summary: OverrideSummary | null;
  /** When the current timer ends and how long it runs in all: the override's 2 min, then the PIN's. */
  until: number;
  ms: number;
  line: BadgeLine | null;
  shake: number;
  /** A flow is open: the keypad takes digits only then. */
  armed: boolean;
  /** When the held act went through with the grant: the receipt's time. */
  approvedAt: number | null;
}

/** The dock's handle on one badge override of the hold on screen. */
export interface BadgeOverride extends BadgeOverrideState {
  open(): void;
  close(): void;
  submitPin(pin: string): void;
  /** Leaves the receipt: the hold ends. */
  done(): void;
}

const IDLE: BadgeOverrideState = {
  view: 'idle',
  step: 'starting',
  summary: null,
  until: 0,
  ms: 0,
  line: null,
  shake: 0,
  armed: false,
  approvedAt: null,
};

const LEVEL = new Set(['LEVEL_TOO_LOW', 'APPROVAL_LEVEL', 'OVERRIDE_FACTOR', 'STEP_UP_REQUIRED']);
const level = BADGE_REASON_COPY.level_too_low;

/** The dock line a refused override leaves, after which Enter PIN and Ask a manager remain. */
export function overrideRefusal(code: string): BadgeLine {
  const known = refusalLine(code);
  if (known && code !== 'PIN_INVALID') return known;
  if (LEVEL.has(code)) return { tone: 'bad', text: `${level.headline}. ${level.sub}` };
  if (code === 'PIN_LOCKED' || code === 'RATE_LIMITED')
    return { tone: 'bad', text: COPY.pinLocked };
  return { tone: 'bad', text: SCAN_HELP_COPY.pin.couldNotApprove };
}

export interface BadgeOverrideDeps {
  api: Pick<
    ScanApi,
    | 'act'
    | 'undo'
    | 'badgeSignIn'
    | 'badgePin'
    | 'staffStepUp'
    | 'overrideStart'
    | 'overrideConfirm'
  >;
  claims: InputClaims;
  /** Which hold the override is for, or null when none can be overridden. A change closes it. */
  holdKey: string | null;
  /** The held act as the server re-derives it, or null when nothing is held. */
  start: () => OverrideStart | null;
  /** Arms a fresh customer presentation after a profile approval. */
  onProfileGrant?: (grant: { overrideId: string; expiresAt: number; actionId: string }) => void;
  /** Ends the hold once the receipt is read. */
  onDone: () => void;
}

/**
 * A manager's badge on the requester's device (D12): the server's summary, then the badge, then
 * the PIN when it asks. The grant is redeemed at once by sending the held act again with
 * `approval: {overrideId}`. A flow is open only while a tray is; every end wipes the read and PIN.
 */
export function useBadgeOverride(d: BadgeOverrideDeps): BadgeOverride {
  const [state, setState] = useState<BadgeOverrideState>(IDLE);
  const flow = useRef<BadgeFlow | null>(null);
  const held = useRef<OverrideStart | null>(null);
  const profileAction = useRef<string | null>(null);
  /** The hold this override started for. */
  const opened = useRef<string | null>(null);
  const live = useRef(true);
  const deps = useRef(d);
  deps.current = d;
  const patch = useCallback((next: Partial<BadgeOverrideState>) => {
    if (live.current) setState((s) => ({ ...s, ...next }));
  }, []);

  const settleRef = useRef<(r: BadgeResult) => void>(() => undefined);
  const open = useCallback(() => {
    const key = deps.current.holdKey;
    const start = key === null ? null : deps.current.start();
    if (!start) return;
    flow.current?.cancel();
    held.current = start;
    profileAction.current = null;
    opened.current = key;
    patch({
      view: 'listen',
      step: 'starting',
      summary: null,
      line: null,
      approvedAt: null,
      armed: true,
    });
    flow.current = openBadgeFlow(
      { api: deps.current.api, claims: deps.current.claims, clock: badgeClock },
      { kind: 'override', start },
      {
        step: (step, summary, until) => {
          const now = badgeClock.now();
          if (summary) {
            profileAction.current = summary.profileActionId ?? null;
            return patch({
              step,
              summary,
              ms: BADGE_LIMITS.overrideChallengeMs,
              ...(until !== undefined ? { until } : {}),
            });
          }
          if (step === 'pin')
            return patch({ step, view: 'pin', until: until ?? now + 60_000, ms: 60_000 });
          patch({ step });
        },
        notice: (why) => {
          if (why === 'not_badge') patch({ line: { tone: 'warn', text: COPY.notBadge } });
          if (why === 'wrong_pin' && live.current)
            setState((s) => ({
              ...s,
              step: 'pin',
              shake: s.shake + 1,
              line: { tone: 'bad', text: COPY.wrongPin },
            }));
        },
        retryPin: true,
        result: (r) => {
          flow.current = null;
          patch({ armed: false });
          settleRef.current(r);
        },
      },
    );
  }, [patch]);

  async function redeem(overrideId: string, expiresAt: number) {
    const start = held.current;
    if (!start) return;
    if (opened.current === null || opened.current !== deps.current.holdKey) {
      held.current = null;
      return patch({ view: 'idle', line: null });
    }
    const approval = { overrideId };
    try {
      if (start.kind === 'act') await deps.current.api.act({ ...start.request, approval });
      else if (start.kind === 'undo')
        await deps.current.api.undo(start.scanId, { ...start.request, approval });
      else {
        if (!deps.current.onProfileGrant || !profileAction.current)
          throw new Error('Profile review is unavailable.');
        deps.current.onProfileGrant({ overrideId, expiresAt, actionId: profileAction.current });
      }
      patch({ view: 'approved', approvedAt: badgeClock.now(), line: null });
    } catch (error) {
      const status = (error as { status?: number } | null)?.status;
      const code = (error as { code?: string } | null)?.code ?? '';
      patch({
        view: 'refused',
        line: status === 0 ? { tone: 'bad', text: COPY.needsConnection } : overrideRefusal(code),
      });
    }
  }

  function settle(r: BadgeResult) {
    switch (r.kind) {
      case 'cancelled':
        return;
      case 'timeout':
      case 'session':
        return patch({ view: 'idle', line: null });
      case 'network':
        return patch({ view: 'refused', line: { tone: 'bad', text: COPY.needsConnection } });
      case 'grant':
        patch({ step: 'checking' });
        return void redeem(r.overrideId, r.expiresAt);
      case 'refused':
        if (r.code === 'INPUT_BUSY') return patch({ view: 'idle', line: null });
        return patch({ view: 'refused', line: overrideRefusal(r.code) });
    }
  }
  settleRef.current = settle;

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      flow.current?.cancel();
      flow.current = null;
    };
  }, []);

  const close = useCallback(() => {
    flow.current?.cancel();
    flow.current = null;
    held.current = null;
    opened.current = null;
    patch({ view: 'idle', line: null, armed: false });
  }, [patch]);
  // The hold ended, changed, or the device can no longer override it: nothing of the old one stays.
  const { holdKey } = d;
  useEffect(() => {
    if (opened.current !== null && opened.current !== holdKey) close();
  }, [holdKey, close]);
  const submitPin = useCallback((pin: string) => flow.current?.submitPin(pin), []);
  const done = useCallback(() => {
    held.current = null;
    opened.current = null;
    setState(IDLE);
    deps.current.onDone();
  }, []);

  return { ...state, open, close, submitPin, done };
}
