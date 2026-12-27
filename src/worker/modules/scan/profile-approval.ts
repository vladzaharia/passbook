import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileNoticeDigest } from '../people/decision.ts';
import { prepareProfileOutputs } from '../people/profile-outputs.ts';
import type { ScanActor } from './actor.ts';
import type { Review } from './repo-profile-checks.ts';
import { boundReceipt, grantFields, type ViewerReceipt } from './repo-profile-outcome.ts';

export const declined = () =>
  new ConflictError('This presentation requires a fresh check.', 'PROFILE_REVIEW_REQUIRED');

export async function activeDecision(
  ctx: ServiceContext,
  actor: ScanActor,
  row: Review,
  required = true,
) {
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  const now = ctx.clock.now();
  if (
    row.state !== 'approved' ||
    row.suppressed !== 0 ||
    !row.decisionId ||
    !row.checkRevision ||
    row.approvedAt === null ||
    (row.delegationUntil !== null && row.delegationUntil <= now) ||
    row.approvedAt + policy.durationSeconds * 1000 <= now ||
    policy.purpose !== 'day_pass_eligibility' ||
    policy.channel !== 'staff_view' ||
    !policy.allowedRequired.includes(required) ||
    !policy.allowedAskAt.includes(row.askAt) ||
    row.ownerGeneration <= 0
  )
    throw declined();
  const scope = {
    orgId: actor.orgId,
    mode: 'test' as const,
    passId: row.passId,
    relationshipId: row.relationshipId,
    relationshipGeneration: row.relationshipGeneration,
    ownerGeneration: row.ownerGeneration,
  };
  const [digest, grant, outputs] = await Promise.all([
    profileNoticeDigest({
      ...scope,
      id: row.requestId,
      passPolicyId: row.passPolicyId,
      subjectId: row.subjectId,
      linkId: row.linkId,
      profileId: row.profileId,
      state: 'approved',
      revision: row.requestRevision,
      required: required ? 1 : 0,
      askAt: row.askAt,
      termsJson: row.terms,
      policyEpoch: row.policyEpoch,
    }),
    grantFields(ctx.env.DB, actor, row.decisionId),
    prepareProfileOutputs(ctx, scope, policy.outputs),
  ]);
  if (
    grant.length !== policy.outputs.length ||
    outputs.fields.some(
      (field) =>
        !field.available ||
        !grant.some(
          (g) =>
            g.output === field.output &&
            (g.version === field.version ||
              (policy.use === 'ongoing' && policy.updates === 'follow_updates')) &&
            g.assurance === field.assurance,
        ),
    )
  )
    throw declined();
  return { digest, fields: grant, once: policy.use === 'once' };
}

export async function approvalChecks(
  ctx: ServiceContext,
  actor: ScanActor,
  row: Review,
  v: ViewerReceipt,
) {
  const now = ctx.clock.now();
  if (
    row.policyEpoch !== v.policyEpoch ||
    row.passId !== v.passId ||
    row.requestId !== v.requestId ||
    row.decisionId !== v.decisionId ||
    row.requestRevision !== v.requestRevision ||
    row.checkRevision !== v.checkRevision ||
    row.recoveryEpoch !== v.recoveryEpoch ||
    row.profileRevision !== v.profileRevision ||
    row.userAccessRevision !== v.userAccessRevision ||
    v.attemptExpiresAt <= now
  )
    throw declined();
  const { digest, fields, once } = await activeDecision(ctx, actor, row);
  return { checks: boundReceipt(row, v, now, digest, fields, once), once };
}
