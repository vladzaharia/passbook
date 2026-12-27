import type {
  ProfilePreflight,
  ProfilePreflightResult,
} from '../../../shared/contracts/scan-profile-checks.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { checkStep } from '../people/check.ts';
import { requestHashOf } from './act-claim.ts';
import type { ScanActor } from './actor.ts';
import { narrowForCandidates } from './admits.ts';
import { credentialTombstoneRefsForInput } from './credential-input.ts';
import { assertPickAllowed } from './pick-lookup.ts';
import { type Attempt, attemptOf, reserveReview, reviewOf } from './repo-profile-checks.ts';
import { findCandidates } from './resolve-candidates.ts';
import { evaluate } from './resolve-evaluate.ts';
import { defaultAction } from './resolve-outcome.ts';
import { scanEpochsOf } from './scan-epochs.ts';

const invalid = () =>
  new ConflictError('Start a new check for this presentation.', 'PROFILE_ATTEMPT_CHANGED');

export function requireProfileScanner(actor: ScanActor) {
  if (
    actor.scanner?.deviceRole !== 'scan' ||
    actor.terminal ||
    actor.apiKeyId ||
    actor.scanningSession?.status !== 'active' ||
    actor.role === null ||
    actor.invalidScannerScope
  )
    throw new ForbiddenError();
  return { scannerId: actor.scanner.id, sessionId: actor.scanningSession.id };
}

export function profileActorDigest(actor: ScanActor) {
  const epochs = scanEpochsOf(actor);
  return sha256Hex(
    JSON.stringify([
      actor.orgId,
      actor.mode,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
      actor.scanner?.staffSince,
      actor.event?.id,
      epochs?.scanner,
      epochs?.staff,
      epochs?.session,
    ]),
  );
}

export async function profilePreflight(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ProfilePreflight,
): Promise<ProfilePreflightResult> {
  const device = requireProfileScanner(actor);
  // A physical presentation needs an independently reserved proof. It cannot fall back to a UID or a code.
  if ('tag' in req.input || req.input.method === 'nfc') return { step: 'retap' };
  assertPickAllowed(actor, req.input);
  const refs = await credentialTombstoneRefsForInput(ctx, actor.orgId, actor.mode, req.input);
  actor = { ...actor, credentialKeysetCommitment: refs.credentialKeysetCommitment };
  if (actor.events)
    actor = narrowForCandidates(
      actor,
      await findCandidates(ctx, actor, req.input, refs),
      ctx.clock.now(),
    );
  const evaluation = await evaluate(ctx, actor, req.input, {}, refs);
  if (evaluation.stop) {
    ctx.log.warn('scan.profile_preflight_refused', { orgId: actor.orgId, code: evaluation.reason });
    return { step: 'desk' };
  }
  const found = evaluation.found;
  if (!found.liveCandidate) return { step: 'desk' };
  if (!found.liveCandidate.profileRequired) return { step: 'none' };
  const action =
    req.actionId === 'auto'
      ? defaultAction(actor, found.scan)
      : found.scan.actions.find((a) => a.id === req.actionId);
  if (action?.kind !== 'check_in') return { step: 'desk' };
  const row = await reviewOf(ctx.env.DB, actor, found.pass.id);
  if (
    !row ||
    row.ownerGeneration !== found.pass.ownerGeneration ||
    row.credentialGeneration !== found.pass.credentialGeneration
  )
    return { step: 'desk' };
  const now = ctx.clock.now();
  const [actorDigest, inputDigest] = await Promise.all([
    profileActorDigest(actor),
    requestHashOf({ ...req, clientTs: now }),
  ]);
  const current = await attemptOf(ctx.env.DB, actor, req.idempotencyKey);
  if (current) {
    if (
      current.actorDigest !== actorDigest ||
      current.inputDigest !== inputDigest ||
      current.passId !== row.passId ||
      current.requestId !== row.requestId ||
      current.policyEpoch !== row.policyEpoch ||
      current.expiresAt <= now ||
      current.state === 'closed' ||
      current.state === 'used'
    )
      throw invalid();
    const step = await checkStep(row, current.id, current.expiresAt, now);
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
    expiresAt: now + 90_000,
    state: 'waiting',
  };
  const result = await checkStep(row, attempt.id, attempt.expiresAt, now);
  if (result.step === 'desk') return result;
  try {
    await reserveReview(ctx, actor, found, row, attempt);
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') throw invalid();
    throw error;
  }
  return result;
}
