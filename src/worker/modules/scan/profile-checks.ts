import type {
  ProfilePreflight,
  ProfilePreflightResult,
} from '../../../shared/contracts/scan-profile-checks.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { checkStep } from '../people/check.ts';
import { profileEnabledForScanner, recordProfileEvent } from '../people/profile-rollout.ts';
import { requestHashOf } from './act-claim.ts';
import type { ScanActor } from './actor.ts';
import { narrowForCandidates } from './admits.ts';
import { credentialTombstoneRefsForInput } from './credential-input.ts';
import { partyAction, partyDevice } from './party-action.ts';
import { defaultAction } from './pick-action.ts';
import { assertPickAllowed } from './pick-lookup.ts';
import { profilePresentation } from './profile-presentation.ts';
import { profileActorDigest, profileViewer, requireReviewDevice } from './profile-scanner.ts';
import { pendingParty } from './repo-party-options.ts';
import { type Attempt, attemptOf, reserveReview, reviewOf } from './repo-profile-checks.ts';
import { customerHold } from './repo-profile-customer.ts';
import { staffStopForReview, staffStopOf } from './repo-profile-staff-stop.ts';
import { findCandidates } from './resolve-candidates.ts';
import { evaluate } from './resolve-evaluate.ts';

export { profileActorDigest, requireProfileScanner } from './profile-scanner.ts';

const invalid = () =>
  new ConflictError('Start a new check for this presentation.', 'PROFILE_ATTEMPT_CHANGED');

export async function profilePreflight(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ProfilePreflight,
): Promise<ProfilePreflightResult> {
  const { lobby, ...device } = requireReviewDevice(actor);
  if (
    lobby &&
    (req.actionId !== 'auto' ||
      !('code' in req.input) ||
      !['camera', 'wedge'].includes(req.input.method))
  )
    throw invalid();
  // A physical presentation needs an independently reserved proof. It cannot fall back to a UID or a code.
  const presentation = 'presentation' in req.input ? req.input.presentation : undefined;
  const reserved = presentation ? await profilePresentation(ctx, actor, presentation) : undefined;
  const proof = reserved?.proof;
  if (proof && (proof.actionId !== req.actionId || proof.operationKey !== req.idempotencyKey))
    throw invalid();
  const input = proof ? { method: 'nfc' as const, passId: proof.passId } : req.input;
  if ('presentation' in input || 'tag' in input || (!proof && input.method === 'nfc'))
    return { step: 'retap' };
  if (!proof && !('presentation' in req.input)) assertPickAllowed(actor, req.input);
  const refs = await credentialTombstoneRefsForInput(ctx, actor.orgId, actor.mode, input);
  actor = { ...actor, credentialKeysetCommitment: refs.credentialKeysetCommitment };
  if (actor.events)
    actor = narrowForCandidates(
      actor,
      await findCandidates(ctx, actor, input, refs),
      ctx.clock.now(),
    );
  const evaluation = await evaluate(ctx, actor, input, {}, refs);
  if (evaluation.stop) {
    ctx.log.warn('scan.profile_preflight_refused', { orgId: actor.orgId, code: evaluation.reason });
    return { step: 'desk' };
  }
  const found = evaluation.found;
  if (!found.liveCandidate) return { step: 'desk' };
  let admission: ReturnType<typeof partyAction>;
  if (req.partyApproval) {
    if (
      lobby ||
      !partyDevice(actor) ||
      (found.liveCandidate.profileRequired && !profileViewer(actor)) ||
      proof ||
      !('code' in input) ||
      !['camera', 'wedge'].includes(input.method) ||
      req.actionId !== 'check_in'
    )
      throw invalid();
    const party = await pendingParty(ctx.env.DB, actor, found.pass.id, ctx.clock.now());
    if (
      !party ||
      party.approvalId !== req.partyApproval ||
      party.idempotencyKey !== req.idempotencyKey
    )
      throw invalid();
    admission = partyAction(found);
    if (!admission) throw invalid();
  }
  if (!found.liveCandidate.profileRequired) return { step: proof ? 'desk' : 'none' };
  if (!profileEnabledForScanner(ctx, 'views', actor)) return { step: 'desk' };
  // Selecting a record is enough for a desk referral, never evidence of a visit.
  if (!proof && 'passId' in input) return { step: 'desk' };
  const action =
    admission ??
    (req.actionId === 'auto'
      ? defaultAction(actor, found.scan)
      : found.scan.actions.find((a) => a.id === req.actionId));
  if (action?.kind !== 'check_in') return { step: 'desk' };
  const row = await reviewOf(ctx.env.DB, actor, found.pass.id);
  if (
    !row ||
    (proof &&
      (proof.relationshipId !== row.relationshipId ||
        proof.policyEpoch !== row.policyEpoch ||
        proof.subjectId !== row.subjectId)) ||
    row.ownerGeneration !== found.pass.ownerGeneration ||
    row.credentialGeneration !== found.pass.credentialGeneration
  )
    return { step: 'desk' };
  if (lobby && row.state === 'approved') return { step: 'desk' };
  if (row.state !== 'approved' && !profileEnabledForScanner(ctx, 'prompts', actor))
    return { step: 'desk' };
  const now = ctx.clock.now();
  const holding =
    row.suppressed !== 1 && !!(await customerHold(ctx.env.DB, actor, row.requestId, now));
  const [actorDigest, inputDigest] = await Promise.all([
    profileActorDigest(actor),
    requestHashOf({
      ...req,
      input,
      presentation,
      clientTs: now,
      ...(req.partyApproval ? { direction: 'in' as const } : {}),
    }),
  ]);
  const canRefer =
    actor.principal === 'scanner' &&
    (lobby || Boolean(actor.staff)) &&
    (Boolean(proof) || ('code' in input && ['camera', 'wedge'].includes(input.method)));
  if (
    holding &&
    (lobby ||
      !actor.staff ||
      !canRefer ||
      reserved?.table === 'shared_sun_verdicts' ||
      !(await staffStopForReview(ctx.env.DB, actor, row, actorDigest, action.id, now)))
  )
    return { step: 'desk' };
  const current = await attemptOf(ctx.env.DB, actor, req.idempotencyKey);
  if (current) {
    if (
      current.actorDigest !== actorDigest ||
      current.inputDigest !== inputDigest ||
      (req.partyApproval && current.actionId !== action.id) ||
      current.passId !== row.passId ||
      current.requestId !== row.requestId ||
      current.policyEpoch !== row.policyEpoch ||
      current.expiresAt <= now ||
      (current.state === 'closed' && !holding) ||
      current.state === 'used'
    )
      throw invalid();
    if (holding)
      return (await staffStopOf(ctx.env.DB, actor, current.id, now))
        ? { step: 'desk', attemptId: current.id }
        : { step: 'desk' };
    const step = await checkStep(row, current.id, current.expiresAt, now, canRefer);
    if (current.state === 'ready' && step.step === 'wait')
      return { step: 'continue', continuation: current.id };
    return step;
  }
  const attempt: Attempt = {
    ...device,
    actorDigest,
    inputDigest,
    actionId: action.id,
    operationKey: req.idempotencyKey,
    id: ctx.ids.id(),
    expiresAt: Math.min(
      now + 90_000,
      row.boundAttempt && row.lobbyDeadline ? row.lobbyDeadline : Infinity,
      proof?.expiresAt ?? Infinity,
    ),
    state: holding ? 'closed' : 'waiting',
    sourceKind: reserved ? (reserved.table === 'scan_presentations' ? 'local' : 'shared') : 'code',
    sourceId: proof?.id ?? null,
    sourceActionId: req.actionId,
  };
  const result = holding
    ? ({ step: 'desk', attemptId: attempt.id } as const)
    : await checkStep(row, attempt.id, attempt.expiresAt, now, canRefer);
  if (result.step === 'desk' && !result.attemptId) return result;
  try {
    await reserveReview(ctx, actor, found, row, attempt, reserved?.checks(now) ?? []);
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') {
      recordProfileEvent(ctx, 'prompts', 'conflict');
      throw invalid();
    }
    recordProfileEvent(ctx, 'prompts', 'error');
    throw error;
  }
  return result;
}
