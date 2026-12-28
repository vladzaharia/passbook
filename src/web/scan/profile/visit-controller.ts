import type { AdmissionParty } from '../../../shared/contracts/scan-parties.ts';
import type {
  ProfilePreflight,
  ProfilePreflightResult,
} from '../../../shared/contracts/scan-profile-checks.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { InputClaims } from '../input/claim.ts';
import type { SharedTap } from '../input/protected-tap.ts';
import type { ActBody, ClockPort } from '../machine/ports.ts';
import { scanId } from '../platform/id.ts';
import { logNativeCode } from '../platform/native-shell-log.ts';
import { redeemShared } from './shared-visit.ts';

import { createVisitApproval, type VisitApproval } from './visit-approval.ts';
import { eligible } from './visit-eligibility.ts';
import { type ReferralApi, visitReferral } from './visit-referral.ts';
import { createVisitReset, type ResetResult } from './visit-reset.ts';
import { visitTap } from './visit-tap.ts';

type Customer = Extract<ProfilePreflightResult, { step: 'review' }>;
export type VisitScreen =
  | Customer
  | { step: 'shared-result'; accepted: boolean }
  | { step: 'shared-tap' }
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
type PartyCheck = Pick<AdmissionParty, 'actionId' | 'idempotencyKey'> & {
  input: Extract<AdmissionParty['input'], { code: string }>;
  partyApproval: string;
};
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
  let reset: ReturnType<typeof createVisitReset> | undefined;
  const publish = (next: VisitScreen | null) => {
    screen = next;
    for (const listener of listeners) listener();
  };
  function start(body: ActBody, end: End) {
    return (
      eligible(body) &&
      begin({ actionId: body.actionId, idempotencyKey: body.idempotencyKey }, end, body)
    );
  }
  function begin(
    operation: { actionId: string; idempotencyKey: string },
    end: End,
    body?: ActBody,
    shared?: SharedTap,
    party?: { request: PartyCheck; signal: AbortSignal; unprotected(): void },
  ) {
    if (screen || party?.signal.aborted) return false;
    const run = new AbortController();
    const { signal } = run;
    let preflight: ProfilePreflight | undefined =
      party?.request ?? (body && { ...operation, input: body.input });
    let activeId: string | undefined;
    let delegated = false;
    let presentation: string | undefined;
    let timeout: unknown;
    let redeemed = false;
    function finish(resume: Resume | null, unprotected = false) {
      if (signal.aborted) return;
      run.abort();
      party?.signal.removeEventListener('abort', cancel);
      clock.clearTimeout(timeout);
      release?.();
      if (!resume && !redeemed) {
        // The same device also expires attempts and proofs independently of cancellation delivery.
        if (activeId)
          void api
            .profileCustomer(activeId, { operation: 'cancel' })
            .catch(() => logNativeCode('scan.profile_cancel_failed'));
        if (presentation)
          void api
            .cancelPresentation(presentation)
            .catch(() => logNativeCode('scan.profile_cancel_failed'));
      }
      activeId = undefined;
      presentation = undefined;
      respond = null;
      reset = undefined;
      referral = null;
      approval = null;
      publish(null);
      if (party && unprotected) party.unprotected();
      else end(resume);
    }
    const cancel = () => finish(null);
    const hold = () => claims.acquire('presentation', { read: () => {}, reset: cancel });
    let release = hold();
    if (!release) return false;
    party?.signal.addEventListener('abort', cancel, { once: true });
    referral = visitReferral(api, clock, signal, () =>
      screen?.step === 'desk' ? activeId : undefined,
    );
    const sameCard = visitTap(claims, api, signal, body, shared);
    approval = createVisitApproval({
      sameCard,
      cancelPresentation: api.cancelPresentation,
      operation,
      claims,
      signal,
      finish,
      now: () => clock.now(),
      presentation: () => presentation,
      originalCode: () => (body && 'code' in body.input ? body.input.code : undefined),
      attempt: () =>
        !party && !shared && screen?.step === 'desk' && delegated ? activeId : undefined,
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
      if (party) return cancel();
      if (!signal.aborted) publish({ step: 'desk' });
    };
    async function check(source: 'begin' | 'refresh' | 'matched') {
      if (!preflight) return cancel();
      publish({ step: 'opening' });
      try {
        const step = await api.profilePreflight(preflight, signal);
        if (signal.aborted) return;
        if (party && source === 'begin' && step.step === 'none') return finish(null, true);
        if (
          step.step === 'retap' &&
          source === 'begin' &&
          body &&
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
          if (shared && presentation) {
            const accepted = await redeemShared(
              api,
              operation.idempotencyKey,
              presentation,
              step.continuation,
              signal,
            );
            if (!signal.aborted) {
              redeemed = accepted;
              publish({ step: 'shared-result', accepted });
            }
          } else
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
          if (!signal.aborted) publish({ step: shared ? 'shared-tap' : 'tap' });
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
    if (body) {
      reset = createVisitReset({
        api,
        body,
        operation,
        signal,
        clock,
        sameCard,
        publish,
        finish,
        screen: () => screen,
        release: () => {
          release?.();
          release = null;
        },
        hold: () => {
          release = hold();
          return !!release;
        },
        hasClaim: () => !!release,
        presentation: () => presentation,
        setPresentation(value) {
          presentation = value;
          if (!value) preflight = { ...operation, input: body.input };
        },
      });
    }
    respond = (event) => {
      if (event === 'cancel') return cancel();
      if (event === 'desk' && screen?.step === 'review' && activeId) delegated = true;
      if (event === 'desk' || event === 'mismatch') return desk();
      if (event === 'retap' && screen?.step === 'retap') void retap();
      if (event === 'staff' && screen?.step === 'staff')
        publish({ step: 'wait', attemptId: screen.attemptId });
      if (event === 'matched' && screen?.step === 'wait') void check('matched');
      if (event === 'refresh' && screen?.step === 'review') void check('refresh');
    };
    if (shared) void retap();
    else void check('begin');
    return true;
  }
  return {
    start,
    startParty(request: PartyCheck, signal: AbortSignal) {
      return new Promise<Pick<AdmissionParty, 'continuation'> | null>((resolve) => {
        const started = begin(request, resolve, undefined, undefined, {
          request,
          signal,
          unprotected: () => resolve({}),
        });
        if (!started) resolve(null);
      });
    },
    startShared(shared: SharedTap, end: End) {
      return begin({ idempotencyKey: scanId(), actionId: 'check_in' }, end, undefined, shared);
    },
    generation: () => generation,
    referral: () => referral?.() ?? null,
    approval: () => (approval?.available() ? approval : null),
    canOpenReset: () => screen?.step === 'desk' && !!reset?.available(),
    openReset: () => reset?.open(),
    finishReset: (result: ResetResult) => reset?.complete(result),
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
