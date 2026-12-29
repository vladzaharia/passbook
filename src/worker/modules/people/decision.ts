import type { ProfileDecisionInput } from '../../../shared/contracts/profile-decision.ts';
import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import { assertKeyNotReserved } from '../../platform/idempotency.ts';
import { sha256Base64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { notifyProjection } from './deliveries.ts';
import { prepareProfileOutputs } from './profile-outputs.ts';
import { profileEnabled } from './profile-rollout.ts';
import { type DecisionRequest, decisionReceipt, decisionRequest } from './repo-decision-read.ts';
import { familyCheck, writeDecision } from './repo-decision-write.ts';
import { projectionStatus } from './repo-deliveries.ts';
import { kioskResetOriginOf } from './repo-kiosk-reset-origin.ts';
import { activeReset } from './repo-reset-read.ts';

const unavailable = () =>
  new ConflictError('Review the current sharing request.', 'PROFILE_DECISION_CONFLICT');
const assurance = { self: 0, endpoint: 1, verified: 2 } as const;

export async function profileNoticeDigest(row: DecisionRequest) {
  return sha256Base64Url(
    JSON.stringify([
      'profile-notice-v1',
      row.orgId,
      row.mode,
      row.passId,
      row.id,
      row.passPolicyId,
      row.relationshipId,
      row.relationshipGeneration,
      row.ownerGeneration,
      row.policyEpoch,
      row.required,
      row.askAt,
      row.termsJson,
    ]),
  );
}

async function notice(ctx: ServiceContext, row: DecisionRequest) {
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.termsJson));
  const digest = await profileNoticeDigest(row);
  const outputs = await prepareProfileOutputs(
    ctx,
    {
      orgId: row.orgId,
      mode: row.mode,
      passId: row.passId,
      relationshipId: row.relationshipId,
      relationshipGeneration: row.relationshipGeneration,
      ownerGeneration: row.ownerGeneration,
    },
    policy.outputs,
  );
  return { policy, digest, outputs };
}

export async function profileDecisionNotice(
  ctx: ServiceContext,
  session: SessionAuth,
  requestId: string,
) {
  const row = await decisionRequest(ctx.env.DB, session, ctx.clock.now(), requestId, false);
  if (!row) throw new NotFoundError();
  if (
    (row.state === 'upcoming' || row.state === 'pending') &&
    !profileEnabled(ctx, 'prompts', row.mode, { orgId: row.orgId })
  )
    throw new NotFoundError();
  const n = await notice(ctx, row);
  const check = await familyCheck(ctx.env.DB, row, n.policy);
  const pendingReset = await activeReset(ctx.env.DB, row, ctx.clock.now());
  const resetPending = pendingReset?.kioskOrigin
    ? Boolean(
        await kioskResetOriginOf(ctx.env.DB, row.orgId, row.mode, pendingReset.id, ctx.clock.now()),
      )
    : false;
  return {
    requestId: row.id,
    state: row.state,
    revision: row.revision,
    required: !!row.required,
    ...(n.policy.channel === 'staff_view'
      ? {
          sample: {
            revision: n.outputs.profileRevision,
            projection: await projectionStatus(ctx, row),
          },
        }
      : {}),
    deskRequired:
      !!check?.requiredLock || (!!row.required && ['declined', 'withdrawn'].includes(row.state)),
    resetPending,
    askAt: row.askAt,
    policy: n.policy,
    noticeDigest: n.digest,
    fields: n.outputs.fields.map(({ output, available, assurance }) => ({
      output,
      available,
      assurance,
    })),
  };
}

export async function decideProfileRequest(
  ctx: ServiceContext,
  session: SessionAuth,
  requestId: string,
  input: ProfileDecisionInput,
  key: string | undefined,
  returnAttempt?: string,
) {
  if (!key) throw new BadRequestError('Send an Idempotency-Key.', 'IDEMPOTENCY_KEY_REQUIRED');
  assertKeyNotReserved(key);
  if (input.delegationId && (returnAttempt || input.operation === 'withdraw'))
    throw new NotFoundError();
  const delegated =
    input.delegationId && input.operation !== 'withdraw'
      ? { id: input.delegationId, operation: input.operation }
      : undefined;
  const row = await decisionRequest(
    ctx.env.DB,
    session,
    ctx.clock.now(),
    requestId,
    true,
    delegated,
  );
  if (!row) throw new NotFoundError();
  const keyHash = await sha256Base64Url(
    JSON.stringify(['profile-decision-key', session.userId, key]),
  );
  const bodyDigest = await sha256Base64Url(
    JSON.stringify([
      'profile-decision-v1',
      requestId,
      input.operation,
      input.expectedRevision,
      input.noticeDigest,
      ...(returnAttempt ? [returnAttempt] : []),
      ...(delegated ? ['delegated', delegated.id] : []),
    ]),
  );
  const receipt = await decisionReceipt(ctx.env.DB, session, ctx.clock.now(), row, keyHash);
  if (receipt) {
    if (receipt.bodyDigest !== bodyDigest)
      throw new ValidationError(
        'The Idempotency-Key was used with a different request.',
        [],
        'IDEMPOTENCY_KEY_REUSED',
      );
    const state =
      receipt.operation === 'accept'
        ? 'approved'
        : receipt.operation === 'decline'
          ? 'declined'
          : 'withdrawn';
    return { decisionId: receipt.id, requestId: row.id, state, revision: receipt.revision };
  }
  if (
    input.operation === 'accept' &&
    !profileEnabled(ctx, 'prompts', row.mode, { orgId: row.orgId })
  )
    throw unavailable();
  if (
    (delegated && !['upcoming', 'pending'].includes(row.state)) ||
    input.expectedRevision !== row.revision ||
    ['used', 'expired'].includes(row.state) ||
    (input.operation === 'withdraw' && row.state !== 'approved') ||
    (input.operation === 'accept' && row.state === 'approved') ||
    (input.operation === 'decline' && row.state === 'declined')
  )
    throw unavailable();
  const n = await notice(ctx, row);
  if (input.noticeDigest !== n.digest) throw unavailable();
  const prior = await familyCheck(ctx.env.DB, row, n.policy);
  if (
    input.operation === 'accept' &&
    (prior?.requiredLock || (row.required && ['declined', 'withdrawn'].includes(row.state)))
  )
    throw new ConflictError('Please see the desk.', 'PROFILE_DESK_REQUIRED');
  if (
    input.operation === 'accept' &&
    n.outputs.fields.some(
      (f) =>
        !f.available ||
        !f.version ||
        !f.assurance ||
        assurance[f.assurance] < assurance[n.policy.assurance],
    )
  )
    throw new ConflictError('The required details are unavailable.', 'PROFILE_OUTPUT_UNAVAILABLE');
  const fields =
    input.operation === 'accept'
      ? n.outputs.fields.map((f) => ({
          output: f.output,
          version: f.version as string,
          assurance: f.assurance as 'self' | 'endpoint' | 'verified',
        }))
      : [];
  try {
    const written = await writeDecision(
      ctx,
      session,
      row,
      n.policy,
      {
        operation: input.operation,
        noticeDigest: n.digest,
        bodyDigest,
        keyHash,
        fields,
        ...(returnAttempt ? { returnAttempt } : {}),
        ...(delegated ? { delegated } : {}),
      },
      prior,
      n.outputs.checks,
    );
    if (
      input.operation === 'accept' &&
      n.policy.purpose === 'visit_receipt' &&
      row.askAt === 'first_scan' &&
      !row.required &&
      profileEnabled(ctx, 'delivery', row.mode, { orgId: row.orgId })
    )
      ctx.waitUntil(
        ctx.env.JOBS.send({ kind: 'profile.first_use', orgId: row.orgId, passId: row.passId }),
      );
    if (n.policy.channel === 'staff_view') ctx.waitUntil(notifyProjection(ctx, row));
    return written;
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    const current = await decisionRequest(
      ctx.env.DB,
      session,
      ctx.clock.now(),
      requestId,
      true,
      delegated,
    );
    if (!current) throw error;
    const replay = await decisionReceipt(ctx.env.DB, session, ctx.clock.now(), current, keyHash);
    if (!replay) throw error;
    if (replay.bodyDigest !== bodyDigest)
      throw new ValidationError(
        'The Idempotency-Key was used with a different request.',
        [],
        'IDEMPOTENCY_KEY_REUSED',
      );
    const state =
      replay.operation === 'accept'
        ? 'approved'
        : replay.operation === 'decline'
          ? 'declined'
          : 'withdrawn';
    return { decisionId: replay.id, requestId: current.id, state, revision: replay.revision };
  }
}
