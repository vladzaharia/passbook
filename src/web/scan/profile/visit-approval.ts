import type { InputClaims } from '../input/claim.ts';
import { scanId } from '../platform/id.ts';
import type { OverrideStart } from '../result/use-badge-override.ts';
import type { Resume } from './visit-controller.ts';

export type ReviewGrant = { overrideId: string; actionId: string; expiresAt: number };
type Scope = {
  claims: InputClaims;
  operation: { idempotencyKey: string; actionId: string };
  signal: AbortSignal;
  attempt: () => string | undefined;
  yieldToBadge: () => void;
  resume: () => void;
  finish: (proof: Resume | null) => void;
  now: () => number;
  presentation: () => string | undefined;
};

export type VisitApproval = ReturnType<typeof createVisitApproval>;

export function createVisitApproval(s: Scope) {
  let challengeKey: string | undefined;
  let grant: ReviewGrant | undefined;
  let active = false;
  function available() {
    return !s.signal.aborted && !!s.attempt();
  }
  function expired() {
    return !grant || s.now() >= grant.expiresAt;
  }
  function restore() {
    if (!active) return;
    active = false;
    if (available()) s.resume();
  }
  function start(): OverrideStart | null {
    const attemptId = s.attempt();
    if (s.signal.aborted || !attemptId || grant || active) return null;
    challengeKey ??= scanId();
    active = true;
    s.yieldToBadge();
    return { kind: 'profile', request: { attemptId, idempotencyKey: challengeKey } };
  }
  function approved(value: ReviewGrant) {
    if (!active || !available()) return false;
    restore();
    if (!available()) return false;
    if (
      value.expiresAt <= s.now() ||
      !value.actionId ||
      value.actionId === 'auto' ||
      (s.operation.actionId !== 'auto' && s.operation.actionId !== value.actionId)
    ) {
      s.finish(null);
      return false;
    }
    grant = value;
    return true;
  }
  s.signal.addEventListener(
    'abort',
    () => {
      grant = undefined;
      active = false;
      challengeKey = undefined;
    },
    { once: true },
  );
  return {
    available,
    claims: s.claims,
    key: s.operation.idempotencyKey,
    start,
    approved,
    restore,
    remaining: () => (grant ? Math.max(0, grant.expiresAt - s.now()) : 0),
    details: () => {
      if (!available() || expired() || !grant) return null;
      return {
        approval: { overrideId: grant.overrideId },
        preflight: { idempotencyKey: s.operation.idempotencyKey, actionId: grant.actionId },
      };
    },
    complete(result: { step: 'continue'; continuation: string } | { step: 'cancel' }) {
      if (!available()) return;
      if (!grant || expired() || result.step === 'cancel') return s.finish(null);
      const presentation = s.presentation();
      s.finish({
        continuation: result.continuation,
        actionId: grant.actionId,
        ...(presentation ? { presentation } : {}),
      });
    },
  };
}
