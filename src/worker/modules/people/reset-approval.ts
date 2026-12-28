import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { ProfileResetApproval } from '../../../shared/contracts/scan-profile-desk.ts';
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
import { profileNoticeDigest } from './decision.ts';
import { prepareProfileOutputs } from './profile-outputs.ts';
import { profileEnabled } from './profile-rollout.ts';
import { decisionRequest } from './repo-decision-read.ts';
import { familyCheck } from './repo-decision-write.ts';
import { kioskResetOriginOf } from './repo-kiosk-reset-origin.ts';
import { outputSubject } from './repo-outputs.ts';
import { stopCaseForTenant } from './repo-profile-stop.ts';
import { activeReset, resetReceipt } from './repo-reset-read.ts';
import { writeResetApproval } from './repo-reset-write.ts';

const missing = () => new NotFoundError('This reset is unavailable.', 'PROFILE_RESET_UNAVAILABLE');
const assurance = { self: 0, endpoint: 1, verified: 2 } as const;
export async function previewReset(ctx: ServiceContext, session: SessionAuth, requestId: string) {
  const row = await decisionRequest(ctx.env.DB, session, ctx.clock.now(), requestId, false);
  if (!row || !profileEnabled(ctx, 'prompts', row.mode, { orgId: row.orgId })) throw missing();
  const invite = await activeReset(ctx.env.DB, row, ctx.clock.now());
  if (!invite) throw missing();
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.termsJson));
  const check = await familyCheck(ctx.env.DB, row, policy);
  const origin = invite.kioskOrigin
    ? await kioskResetOriginOf(ctx.env.DB, row.orgId, row.mode, invite.id, ctx.clock.now())
    : null;
  const stop = !check?.suppressed
    ? await stopCaseForTenant(ctx.env.DB, row.orgId, row.mode, invite.caseId, ctx.clock.now())
    : null;
  const digest = await profileNoticeDigest(row);
  if (
    (invite.kioskOrigin && !origin) ||
    (!check?.suppressed &&
      (!stop ||
        stop.passId !== row.passId ||
        stop.requestId !== row.id ||
        stop.requestRevision !== row.revision)) ||
    (check?.revision ?? 0) !== invite.checkRevision ||
    digest !== invite.noticeDigest
  )
    throw missing();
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
  return {
    invitationId: invite.id,
    expiresAt: invite.expiresAt,
    revision: row.revision,
    noticeDigest: digest,
    policy,
    fields: outputs.fields.map(({ output, available, assurance }) => ({
      output,
      available,
      assurance,
    })),
  };
}
export async function approveReset(
  ctx: ServiceContext,
  session: SessionAuth,
  requestId: string,
  input: ProfileResetApproval,
  key: string | undefined,
) {
  if (!key) throw new BadRequestError('Send an Idempotency-Key.', 'IDEMPOTENCY_KEY_REQUIRED');
  assertKeyNotReserved(key);
  const row = await decisionRequest(ctx.env.DB, session, ctx.clock.now(), requestId, true);
  if (!row || !profileEnabled(ctx, 'prompts', row.mode, { orgId: row.orgId })) throw missing();
  const keyHash = await sha256Base64Url(JSON.stringify(['profile-reset-key', session.userId, key]));
  const bodyDigest = await sha256Base64Url(
    JSON.stringify([
      'profile-reset-v1',
      requestId,
      input.invitationId,
      input.expectedRevision,
      input.noticeDigest,
    ]),
  );
  const prior = await resetReceipt(ctx.env.DB, row, session.userId, keyHash);
  if (prior) {
    if (
      prior.invitationId !== input.invitationId ||
      prior.sessionHash !== session.sessionId ||
      prior.bodyDigest !== bodyDigest
    )
      throw new ValidationError(
        'The Idempotency-Key was used with a different request.',
        [],
        'IDEMPOTENCY_KEY_REUSED',
      );
    return { approvalId: prior.id, expiresAt: prior.expiresAt };
  }
  const invite = await activeReset(ctx.env.DB, row, ctx.clock.now());
  if (!invite || invite.id !== input.invitationId) throw missing();
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.termsJson));
  const check = await familyCheck(ctx.env.DB, row, policy);
  const origin = invite.kioskOrigin
    ? await kioskResetOriginOf(ctx.env.DB, row.orgId, row.mode, invite.id, ctx.clock.now())
    : null;
  const stop = !check?.suppressed
    ? await stopCaseForTenant(ctx.env.DB, row.orgId, row.mode, invite.caseId, ctx.clock.now())
    : null;
  const digest = await profileNoticeDigest(row);
  if (
    (invite.kioskOrigin && !origin) ||
    (!check?.suppressed &&
      (!stop ||
        stop.passId !== row.passId ||
        stop.requestId !== row.id ||
        stop.requestRevision !== row.revision)) ||
    (check?.revision ?? 0) !== invite.checkRevision ||
    digest !== invite.noticeDigest ||
    digest !== input.noticeDigest ||
    row.revision !== input.expectedRevision
  )
    throw missing();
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
  if (
    outputs.fields.some(
      (f) =>
        !f.available ||
        !f.version ||
        !f.assurance ||
        assurance[f.assurance] < assurance[policy.assurance],
    )
  )
    throw new ConflictError('The required details are unavailable.', 'PROFILE_OUTPUT_UNAVAILABLE');
  const subject = await outputSubject(ctx.env.DB, {
    orgId: row.orgId,
    mode: row.mode,
    passId: row.passId,
    relationshipId: row.relationshipId,
    relationshipGeneration: row.relationshipGeneration,
    ownerGeneration: row.ownerGeneration,
  });
  if (
    !subject ||
    subject.userId !== session.userId ||
    subject.profileRevision !== outputs.profileRevision ||
    subject.recoveryEpoch !== outputs.recoveryEpoch
  )
    throw missing();
  return writeResetApproval(
    ctx,
    session,
    row,
    policy,
    invite,
    {
      keyHash,
      bodyDigest,
      profileRevision: outputs.profileRevision,
      recoveryEpoch: outputs.recoveryEpoch,
      accessRevision: subject.accessRevision,
      fields: outputs.fields.map((f) => ({
        output: f.output,
        version: f.version as string,
        assurance: f.assurance as 'self' | 'endpoint' | 'verified',
      })),
    },
    outputs.checks,
    origin ?? undefined,
    stop ?? undefined,
  );
}
