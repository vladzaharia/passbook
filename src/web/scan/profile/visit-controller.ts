import type {
  ProfilePreflight,
  ProfilePreflightResult,
} from '../../../shared/contracts/scan-profile-checks.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { InputClaims } from '../input/claim.ts';
import { beginProtectedTap } from '../input/protected-tap.ts';
import type { ActBody, ClockPort } from '../machine/ports.ts';

import { createVisitApproval, type VisitApproval } from './visit-approval.ts';
import { eligible } from './visit-eligibility.ts';
import { type ReferralApi, visitReferral } from './visit-referral.ts';

type Customer = Extract<ProfilePreflightResult, { step: 'review' }>;
export type VisitScreen =
  | Customer
  | { step: 'opening' | 'retap' | 'tap' }
  | { step: 'desk'; resetUnavailable?: boolean }
  | { step: 'staff' | 'wait'; attemptId: string }
  | { step: 'reset'; invitationId: string; actionId: string };
export type Resume = { continuation: string; presentation?: string; actionId?: string };
type VisitApi = ReferralApi &
  Pick<
    ScanApi,
    | 'bindProfileResetTarget'
    | 'profileCustomer'
    | 'profilePreflight'
    | 'presentationIntent'
    | 'reservePresentation'
    | 'presentationStatus'
    | 'cancelPresentation'
    | 'redeemPresentation'
  >;
type End = (resume: Resume | null) => void;
export type VisitController = ReturnType<typeof createVisitController>;
type Event = 'desk' | 'cancel' | 'staff' | 'refresh' | 'retap' | 'matched' | 'mismatch';

export function visitForSession(
  session: ScanSession,
  api: VisitApi,
  claims: InputClaims,
  clock: ClockPort,
) {
  return session.principal === 'scanner' &&
    session.scanner?.mode === 'test' &&
    isStaffDeviceRole(session.scanner.deviceRole)
    ? createVisitController(api, claims, clock)
    : undefined;
}
export function createVisitController(api: VisitApi, claims: InputClaims, clock: ClockPort) {
  let generation = 0;
  let approval: VisitApproval | null = null;
  let referral: ReturnType<typeof visitReferral> | null = null;
  const listeners = new Set<() => void>();
  let screen: VisitScreen | null = null;
  let respond: ((event: Event) => void) | null = null;
  let presentationForReset = () => false;
  let openReset: (() => void) | null = null;
  let finishReset:
    | ((result: { step: 'continue'; continuation: string } | { step: 'cancel' }) => void)
    | null = null;
  const publish = (next: VisitScreen | null) => {
    screen = next;
    for (const listener of listeners) listener();
  };
  function start(body: ActBody, end: End) {
    if (screen || !eligible(body)) return false;
    const run = new AbortController();
    const { signal } = run;
    const { actionId, idempotencyKey } = body;
    const operation = { actionId, idempotencyKey };
    let preflight: ProfilePreflight = { ...operation, input: body.input };
    let activeId: string | undefined;
    let delegated = false;
    let presentation: string | undefined;
    let resetTried = false;
    let timeout: unknown;
    function finish(resume: Resume | null) {
      if (signal.aborted) return;
      run.abort();
      clock.clearTimeout(timeout);
      release?.();
      if (!resume) {
        // The same device also expires attempts and proofs independently of cancellation delivery.
        if (activeId)
          void api
            .profileCustomer(activeId, { operation: 'cancel' })
            .catch((error: unknown) => void error);
        if (presentation)
          void api.cancelPresentation(presentation).catch((error: unknown) => void error);
      }
      activeId = undefined;
      presentation = undefined;
      respond = null;
      presentationForReset = () => false;
      openReset = null;
      finishReset = null;
      referral = null;
      approval = null;
      publish(null);
      end(resume);
    }
    const cancel = () => finish(null);
    const hold = () => claims.acquire('presentation', { read: () => {}, reset: cancel });
    let release = hold();
    if (!release) return false;
    referral = visitReferral(api, clock, signal, () =>
      screen?.step === 'desk' ? activeId : undefined,
    );
    function sameCard(review: typeof operation, ready: () => void) {
      const uid = 'tag' in body.input ? body.input.tag.uid : undefined;
      let sent = false;
      return beginProtectedTap(
        claims,
        {
          presentationIntent: api.presentationIntent,
          reservePresentation(request, signal) {
            // Only a continuity check. The Worker authenticates fresh SUN evidence.
            if (!uid || uid !== request.evidence.tag.uid)
              return Promise.reject(new Error('Card changed.'));
            sent = true;
            return api.reservePresentation(request, signal);
          },
          presentationStatus(key, signal) {
            if (!sent) return Promise.reject(new Error('No reservation.'));
            return api.presentationStatus(key, signal);
          },
        },
        review,
        signal,
        ready,
      );
    }
    approval = createVisitApproval({
      sameCard,
      cancelPresentation: api.cancelPresentation,
      operation,
      claims,
      signal,
      finish,
      now: () => clock.now(),
      presentation: () => presentation,
      originalCode: () => ('code' in body.input ? body.input.code : undefined),
      attempt: () => (screen?.step === 'desk' && delegated ? activeId : undefined),
      yieldToBadge() {
        release?.();
        release = null;
      },
      resume() {
        release = hold();
        if (!release) cancel();
      },
    });
    timeout = clock.setTimeout(cancel, 90_000);
    const desk = () => {
      if (!signal.aborted) publish({ step: 'desk' });
    };
    async function check(source: 'begin' | 'refresh' | 'matched') {
      publish({ step: 'opening' });
      try {
        const step = await api.profilePreflight(preflight, signal);
        if (signal.aborted) return;
        if (
          step.step === 'retap' &&
          source === 'begin' &&
          'tag' in body.input &&
          body.input.tag.ndef &&
          !body.input.tag.incomplete &&
          body.input.tag.uid &&
          !body.input.tag.uidRandom &&
          body.input.tag.source !== 'keyboard'
        ) {
          publish({ step: 'retap' });
          return;
        }
        if (step.step === 'desk' && step.attemptId && source !== 'matched') {
          if (activeId && activeId !== step.attemptId) return cancel();
          activeId = step.attemptId;
          delegated = true;
          return desk();
        }
        if (step.step === 'review' && source !== 'matched') {
          if (activeId && activeId !== step.request.attemptId) return desk();
          activeId = step.request.attemptId;
          publish(step);
          return;
        }
        if (step.step === 'wait' && source !== 'matched') {
          if (activeId && activeId !== step.attemptId) return desk();
          activeId = step.attemptId;
          publish({ step: 'staff', attemptId: activeId });
          return;
        }
        if (step.step === 'continue' && source === 'matched' && activeId === step.continuation) {
          finish({ continuation: step.continuation, ...(presentation ? { presentation } : {}) });
          return;
        }
        desk();
      } catch {
        desk();
      }
    }
    async function retap() {
      publish({ step: 'opening' });
      release?.();
      release = null;
      try {
        const receipt = await sameCard(operation, () => {
          if (!signal.aborted) publish({ step: 'tap' });
        });
        if (signal.aborted) return;
        release = hold();
        if (!release) return cancel();
        if (receipt.state !== 'reserved' || receipt.expiresAt <= clock.now()) return desk();
        presentation = receipt.presentation;
        preflight = { ...operation, input: { presentation } };
        await check('refresh');
      } catch {
        if (signal.aborted) return;
        release = hold();
        if (!release) return cancel();
        desk();
      }
    }
    presentationForReset = () =>
      !resetTried &&
      (!!presentation ||
        ('tag' in body.input &&
          !!body.input.tag.ndef &&
          !body.input.tag.incomplete &&
          !!body.input.tag.uid &&
          !body.input.tag.uidRandom &&
          body.input.tag.source !== 'keyboard'));
    openReset = () => {
      if (screen?.step !== 'desk' || !presentationForReset()) return;
      resetTried = true;
      publish({ step: 'opening' });
      void (async () => {
        try {
          if (!presentation) {
            release?.();
            release = null;
            const receipt = await sameCard(operation, () => {
              if (!signal.aborted) publish({ step: 'tap' });
            });
            if (signal.aborted) return;
            release = hold();
            if (!release) return cancel();
            if (receipt.state !== 'reserved' || receipt.expiresAt <= clock.now()) {
              publish({ step: 'desk', resetUnavailable: true });
              return;
            }
            presentation = receipt.presentation;
          }
          const proof = presentation;
          publish({ step: 'opening' });
          const target = await api.bindProfileResetTarget(
            { presentation: proof, ...operation },
            { signal },
          );
          if (!signal.aborted && presentation === proof) publish({ step: 'reset', ...target });
        } catch {
          if (signal.aborted) return;
          if (presentation) {
            void api.cancelPresentation(presentation).catch((error: unknown) => void error);
            presentation = undefined;
            preflight = { ...operation, input: body.input };
          }
          if (!release) release = hold();
          if (!release) return cancel();
          publish({ step: 'desk', resetUnavailable: true });
        }
      })();
    };
    finishReset = (result) => {
      if (screen?.step !== 'reset' || !presentation) return;
      if (result.step === 'continue')
        finish({ continuation: result.continuation, presentation, actionId: screen.actionId });
      else finish(null);
    };
    respond = (event) => {
      if (event === 'cancel') return cancel();
      if (event === 'desk' || event === 'mismatch') return desk();
      if (event === 'retap' && screen?.step === 'retap') void retap();
      if (event === 'staff' && screen?.step === 'staff')
        publish({ step: 'wait', attemptId: screen.attemptId });
      if (event === 'matched' && screen?.step === 'wait') void check('matched');
      if (event === 'refresh' && screen?.step === 'review') void check('refresh');
    };
    void check('begin');
    return true;
  }
  return {
    start,
    generation: () => generation,
    referral: () => referral?.() ?? null,
    approval: () => (approval?.available() ? approval : null),
    canOpenReset: () => screen?.step === 'desk' && !!openReset && !!presentationForReset(),
    openReset: () => openReset?.(),
    finishReset: (result: { step: 'continue'; continuation: string } | { step: 'cancel' }) =>
      finishReset?.(result),
    invalidate() {
      generation++;
      respond?.('cancel');
    },
    active: () => screen !== null,
    snapshot: () => screen,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    respond: (event: Event) => respond?.(event),
    cancel: () => respond?.('cancel'),
    redeem: api.redeemPresentation,
  };
}
