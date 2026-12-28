import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { DeskAuthorize } from '../../../shared/contracts/scan-profile-desk.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileNoticeDigest } from './decision.ts';
import { decisionRequest } from './repo-decision-read.ts';
import { familyCheck } from './repo-decision-write.ts';
import { challengeByHash, insertDeskProof, priorDeskProof } from './repo-desk-proof.ts';
import { staffStopHandoffOf, stopHandoffOf } from './repo-profile-stop.ts';

const missing = () => new NotFoundError('This handoff is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
export async function authorizeDeskHandoff(
  ctx: ServiceContext,
  session: SessionAuth,
  requestId: string,
  input: DeskAuthorize,
) {
  await enforceRateLimit(ctx.env, 'RL_REFRESH', `desk-handoff:${session.userId}`);
  const now = ctx.clock.now();
  const [challenge, row] = await Promise.all([
    challengeByHash(ctx.env.DB, await sha256Hex(input.locator), now),
    decisionRequest(ctx.env.DB, session, now, requestId, true),
  ]);
  if (
    !challenge ||
    challenge.id !== input.challengeId ||
    !row ||
    row.orgId !== challenge.orgId ||
    row.passId !== challenge.passId ||
    row.mode !== challenge.mode ||
    !row.required
  )
    throw missing();
  const digest = await profileNoticeDigest(row);
  if (row.revision !== input.expectedRevision || digest !== input.noticeDigest)
    throw new ConflictError('Review the current sharing request.', 'PROFILE_DECISION_CONFLICT');
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.termsJson));
  const check = await familyCheck(ctx.env.DB, row, policy);
  const stop = !check?.suppressed
    ? ((await stopHandoffOf(ctx.env.DB, row.orgId, row.mode, challenge.id, now)) ??
      (await staffStopHandoffOf(ctx.env.DB, row.orgId, row.mode, challenge.id, now)))
    : null;
  if (
    !check?.suppressed &&
    (!stop ||
      stop.passId !== row.passId ||
      stop.requestId !== row.id ||
      stop.requestRevision !== row.revision ||
      stop.relationshipId !== row.relationshipId ||
      stop.relationshipGeneration !== row.relationshipGeneration)
  )
    throw missing();
  const prior = await priorDeskProof(ctx.env.DB, challenge);
  if (prior) {
    if (
      prior.requestId !== row.id ||
      prior.actorUserId !== session.userId ||
      prior.sessionHash !== session.sessionId ||
      prior.requestRevision !== row.revision ||
      prior.noticeDigest !== digest ||
      prior.expiresAt <= now ||
      prior.consumedAt !== null
    )
      throw missing();
    return { ok: true as const, expiresAt: prior.expiresAt };
  }
  if (
    !(await insertDeskProof(
      ctx,
      session,
      row,
      policy,
      challenge,
      check?.revision ?? 0,
      digest,
      stop ?? undefined,
    ))
  )
    throw missing();
  return { ok: true as const, expiresAt: challenge.expiresAt };
}

export async function previewDeskHandoff(
  ctx: ServiceContext,
  session: SessionAuth,
  requestId: string,
  locator: string,
) {
  await enforceRateLimit(ctx.env, 'RL_REFRESH', `desk-handoff:${session.userId}`);
  const now = ctx.clock.now();
  const [challenge, row] = await Promise.all([
    challengeByHash(ctx.env.DB, await sha256Hex(locator), now),
    decisionRequest(ctx.env.DB, session, now, requestId, true),
  ]);
  if (
    !challenge ||
    !row ||
    row.orgId !== challenge.orgId ||
    row.passId !== challenge.passId ||
    row.mode !== challenge.mode ||
    !row.required
  )
    throw missing();
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.termsJson));
  const check = await familyCheck(ctx.env.DB, row, policy);
  const stop = !check?.suppressed
    ? ((await stopHandoffOf(ctx.env.DB, row.orgId, row.mode, challenge.id, now)) ??
      (await staffStopHandoffOf(ctx.env.DB, row.orgId, row.mode, challenge.id, now)))
    : null;
  if (
    !check?.suppressed &&
    (!stop ||
      stop.passId !== row.passId ||
      stop.requestId !== row.id ||
      stop.requestRevision !== row.revision ||
      stop.relationshipId !== row.relationshipId ||
      stop.relationshipGeneration !== row.relationshipGeneration)
  )
    throw missing();
  return {
    challengeId: challenge.id,
    device: challenge.device,
    site: challenge.site,
    expiresAt: challenge.expiresAt,
    requestRevision: row.revision,
    noticeDigest: await profileNoticeDigest(row),
  };
}
