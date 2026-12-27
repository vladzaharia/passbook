import type { ScanApi } from '../api/scan-api.ts';
import type { InputClaims } from '../input/claim.ts';
import { scanId } from '../platform/id.ts';
import { logNativeCode } from '../platform/native-shell-log.ts';
import type { OverrideStart } from '../result/use-badge-override.ts';
import type { Resume } from './visit-controller.ts';

export type ReviewGrant = { overrideId: string; actionId: string; expiresAt: number };
type Scope = {
  claims: InputClaims;
  operation: { idempotencyKey: string; actionId: string };
  signal: AbortSignal;
  sameCard: (
    operation: Scope['operation'],
    ready: () => void,
  ) => ReturnType<ScanApi['reservePresentation']>;
  cancelPresentation: ScanApi['cancelPresentation'];
  attempt: () => string | undefined;
  yieldToBadge: () => void;
  resume: () => void;
  finish: (proof: Resume | null) => void;
  now: () => number;
  originalCode: () => string | undefined;
  presentation: () => string | undefined;
};

export type VisitApproval = ReturnType<typeof createVisitApproval>;

export function createVisitApproval(s: Scope) {
  let challengeKey: string | undefined;
  let grant: ReviewGrant | undefined;
  let active = false;
  let confirming = false;
  let confirmed: string | undefined;
  let releaseCode: (() => void) | null = null;
  let codeChecked = false;
  const needsCode = () => !s.presentation() && !codeChecked;
  const needsTap = () => !!s.presentation() && !confirmed;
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
  function confirmCode(done: () => void) {
    if (!grant || expired() || !available() || !needsCode() || releaseCode) return false;
    s.yieldToBadge();
    const stop = () => s.finish(null);
    releaseCode = s.claims.acquire('badge', {
      read(read) {
        if (
          !available() ||
          expired() ||
          !('code' in read) ||
          !['camera', 'wedge'].includes(read.method) ||
          !read.code ||
          read.code !== s.originalCode()
        )
          return stop();
        releaseCode?.();
        releaseCode = null;
        codeChecked = true;
        s.resume();
        if (available()) done();
      },
      reset: stop,
      refused: stop,
    });
    if (!releaseCode) stop();
    return !!releaseCode;
  }
  async function confirmCard(ready: () => void) {
    if (!grant || expired() || !available() || !challengeKey || !needsTap() || confirming)
      return false;
    confirming = true;
    s.yieldToBadge();
    try {
      const receipt = await s.sameCard(
        { idempotencyKey: challengeKey, actionId: grant.actionId },
        ready,
      );
      if (!available()) return false;
      if (
        receipt.state !== 'reserved' ||
        receipt.expiresAt <= s.now() ||
        receipt.presentation === s.presentation() ||
        expired()
      ) {
        s.finish(null);
        return false;
      }
      confirmed = receipt.presentation;
      s.resume();
      return available();
    } catch {
      if (available()) s.finish(null);
      return false;
    }
  }
  s.signal.addEventListener(
    'abort',
    () => {
      releaseCode?.();
      releaseCode = null;
      codeChecked = false;
      if (confirmed)
        void s
          .cancelPresentation(confirmed)
          .catch(() => logNativeCode('scan.presentation_cancel_failed'));
      confirmed = undefined;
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
    needsTap,
    needsCode,
    confirmCode,
    confirmCard,
    restore,
    remaining: () => (grant ? Math.max(0, grant.expiresAt - s.now()) : 0),
    details: () => {
      if (!available() || expired() || !grant || needsTap() || needsCode()) return null;
      return {
        approval: { overrideId: grant.overrideId },
        ...(confirmed && challengeKey
          ? {
              claims: s.claims,
              confirmedTap: { presentation: confirmed, idempotencyKey: challengeKey },
            }
          : {}),
        preflight: { idempotencyKey: s.operation.idempotencyKey, actionId: grant.actionId },
      };
    },
    complete(result: { step: 'continue'; continuation: string } | { step: 'cancel' }) {
      if (!available()) return;
      if (!grant || expired() || needsTap() || needsCode() || result.step === 'cancel')
        return s.finish(null);
      const presentation = s.presentation();
      // Both reservations transfer to the admission. A later cancellation must not race it.
      confirmed = undefined;
      s.finish({
        continuation: result.continuation,
        actionId: grant.actionId,
        ...(presentation ? { presentation } : {}),
      });
    },
  };
}
