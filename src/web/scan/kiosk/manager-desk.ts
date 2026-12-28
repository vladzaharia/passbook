import {
  KioskDeskAdmitSchema,
  KioskDeskAdmittedSchema,
} from '../../../shared/contracts/scan-kiosk-profile-admit.ts';
import {
  DeskCancelledSchema,
  DeskCaseSchema,
  DeskChallengeCancelledSchema,
  DeskChallengeResultSchema,
  DeskResolveResultSchema,
} from '../../../shared/contracts/scan-profile-desk.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { cardReview } from './manager-card.ts';
import type { KioskManagerPort, ManagerCase, ManagerPresentation } from './manager-port.ts';
import { cancelManagerPresentation, prepareManagerPresentation } from './manager-presentation.ts';

const path = '/kiosk/staff/profile-desk';
type Device = Pick<ScanApi, 'request' | 'kioskProfileAttemptAction'>;
const options = (signal?: AbortSignal) =>
  ({ sensitive: true, retry: false, ...(signal ? { signal } : {}) }) as const;
type Capture = Awaited<ReturnType<typeof prepareManagerPresentation>>;
type Handoff = {
  challengeId: string;
  actionId: string;
  expiresAt: number;
  signal: AbortSignal;
  capture?: Capture;
  operation?: string;
  proof?: ManagerPresentation;
  opening?: true;
};

// One device, one manager session. Never retain the guest's original code or a reusable presentation.
export function managerDesk(
  api: Device,
  newId: () => string,
  now: () => number,
  allowCard = false,
): KioskManagerPort {
  let handoff: Handoff | undefined;
  let opened: { current: ManagerCase; actionId: string; signal: AbortSignal } | undefined;
  const caseAction = (current: ManagerCase, signal: AbortSignal) => {
    signal.throwIfAborted();
    if (
      !opened ||
      opened.current.caseId !== current.caseId ||
      opened.current.revision !== current.revision ||
      opened.current.presentationId !== current.presentationId ||
      opened.signal !== signal ||
      opened.current.expiresAt <= now()
    )
      throw new Error('Case expired.');
    return opened.actionId;
  };
  const active = (signal: AbortSignal) => {
    signal.throwIfAborted();
    if (!handoff || handoff.signal !== signal || handoff.expiresAt <= now())
      throw new Error('Handoff expired.');
    return handoff;
  };
  return {
    ...(allowCard ? { card: cardReview(api.request, now, newId, caseAction) } : {}),
    async challenge(attemptId, signal) {
      const { actionId } = await api.kioskProfileAttemptAction({ attemptId }, options(signal));
      signal.throwIfAborted();
      if (actionId === 'auto') throw new Error('Missing action.');
      const challenge = await api.request(
        'POST',
        `${path}/challenge`,
        DeskChallengeResultSchema,
        { attemptId, idempotencyKey: newId() },
        options(signal),
      );
      if (!signal.aborted)
        handoff = {
          challengeId: challenge.challengeId,
          actionId,
          expiresAt: challenge.expiresAt,
          signal,
        };
      return challenge;
    },
    async arm(challengeId, idempotencyKey, signal) {
      const scope = active(signal);
      if (challengeId !== scope.challengeId || scope.operation) throw new Error('Wrong handoff.');
      scope.operation = idempotencyKey;
      const capture = await prepareManagerPresentation(
        api.request,
        scope.actionId,
        idempotencyKey,
        signal,
        now,
        true,
      );
      if (active(signal) !== scope) throw new Error('Handoff changed.');
      scope.capture = capture;
    },
    async reserve({ tag, idempotencyKey }, signal) {
      const scope = active(signal);
      if (!scope.capture || scope.operation !== idempotencyKey) throw new Error('No armed reader.');
      const capture = scope.capture;
      delete scope.capture;
      const proof = await capture(tag);
      if (signal.aborted || handoff !== scope || scope.expiresAt <= now()) {
        if (proof.reference) await cancelManagerPresentation(api.request, proof.reference);
        throw new Error('Handoff expired.');
      }
      scope.proof = proof;
      return proof;
    },
    async open(proof, signal, challengeId) {
      const scope = active(signal);
      if (
        scope.opening ||
        scope.proof !== proof ||
        proof.expiresAt <= now() ||
        challengeId !== scope.challengeId
      )
        throw new Error('Wrong presentation.');
      scope.opening = true;
      const current = await api.request(
        'POST',
        `${path}/open`,
        DeskCaseSchema,
        {
          challengeId,
          idempotencyKey: proof.idempotencyKey,
          ...(proof.basic ? { basic: proof.basic } : { presentation: proof.reference }),
        },
        options(signal),
      );
      delete scope.proof;
      if (handoff === scope) {
        handoff = undefined;
        if (!signal.aborted) opened = { current, actionId: scope.actionId, signal };
        signal.addEventListener(
          'abort',
          () => {
            if (opened?.signal === signal) opened = undefined;
          },
          { once: true },
        );
      }
      return current;
    },
    async resolve(current, action, signal) {
      caseAction(current, signal);
      const choice =
        action === 'reset'
          ? { action, reason: 'reconsider' }
          : { action, reason: 'checked_in_person' };
      const answer = await api.request(
        'POST',
        `${path}/resolve`,
        DeskResolveResultSchema,
        {
          caseId: current.caseId,
          presentationId: current.presentationId,
          expectedRevision: current.revision,
          idempotencyKey: newId(),
          choice,
        },
        options(signal),
      );
      if (answer.caseId !== current.caseId || answer.revision <= current.revision)
        throw new Error('Different case.');
      return answer;
    },
    async admit(body, signal) {
      if (!opened || opened.current.caseId !== body.caseId) throw new Error('Different case.');
      caseAction(opened.current, signal);
      opened = undefined;
      return api.request(
        'POST',
        `${path}/admit`,
        KioskDeskAdmittedSchema,
        KioskDeskAdmitSchema.parse(body),
        options(signal),
      );
    },
    async cancelChallenge(challengeId) {
      const prior = handoff?.challengeId === challengeId ? handoff : undefined;
      if (prior) handoff = undefined;
      await Promise.all([
        api.request(
          'POST',
          `${path}/challenge/cancel`,
          DeskChallengeCancelledSchema,
          { challengeId, idempotencyKey: newId() },
          options(),
        ),
        ...(prior?.proof?.reference
          ? [cancelManagerPresentation(api.request, prior.proof.reference)]
          : []),
      ]);
    },
    async cancel(current) {
      if (opened?.current.caseId === current.caseId) opened = undefined;
      await api.request(
        'POST',
        `${path}/cancel`,
        DeskCancelledSchema,
        {
          caseId: current.caseId,
          presentationId: current.presentationId,
          expectedRevision: current.revision,
          idempotencyKey: newId(),
        },
        options(),
      );
    },
  };
}
