import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { exists } from '../../platform/authority-cond.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileNoticeDigest } from '../people/decision.ts';
import { prepareProfileOutputs } from '../people/profile-outputs.ts';
import { type ActRequest, requestHashOf } from './act-claim.ts';
import type { ScanActor } from './actor.ts';
import { profileActorDigest, requireProfileScanner } from './profile-checks.ts';
import { profilePresentation } from './profile-presentation.ts';
import { attemptOf, type Review, reviewOf } from './repo-profile-checks.ts';
import {
  boundReceipt,
  grantFields,
  type ViewerReceipt,
  viewerReceipt,
} from './repo-profile-outcome.ts';

const declined = () =>
  new ConflictError('This presentation requires a fresh check.', 'PROFILE_REVIEW_REQUIRED');

export async function activeDecision(ctx: ServiceContext, actor: ScanActor, row: Review) {
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  const now = ctx.clock.now();
  if (
    row.state !== 'approved' ||
    row.suppressed !== 0 ||
    !row.decisionId ||
    !row.checkRevision ||
    row.approvedAt === null ||
    row.approvedAt + policy.durationSeconds * 1000 <= now ||
    policy.purpose !== 'day_pass_eligibility' ||
    policy.channel !== 'staff_view' ||
    !policy.allowedRequired.includes(true) ||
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
      required: 1,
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

export interface ProfileAdmission {
  passId: string;
  checks: Check[];
}

export async function authorizeProfileAdmission(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
) {
  if (!req.continuation) return;
  requireProfileScanner(actor);
  if (
    actor.mode !== 'test' ||
    (req.input.method === 'nfc') !== !!req.presentation ||
    req.group ||
    req.origin ||
    req.approval ||
    req.overrideOf ||
    req.redeem ||
    req.override ||
    req.approveAs ||
    req.via ||
    req.unverified ||
    req.onWin ||
    req.gateConds ||
    req.onWinTables
  )
    throw declined();
  const [attempt, inputDigest, actorDigest] = await Promise.all([
    attemptOf(ctx.env.DB, actor, req.idempotencyKey),
    requestHashOf({ ...req, continuation: undefined }),
    profileActorDigest(actor),
  ]);
  if (
    !attempt ||
    attempt.id !== req.continuation ||
    attempt.state !== 'ready' ||
    attempt.expiresAt <= ctx.clock.now() ||
    attempt.inputDigest !== inputDigest ||
    attempt.actorDigest !== actorDigest
  )
    throw declined();
  const [row, receipt] = await Promise.all([
    reviewOf(ctx.env.DB, actor, attempt.passId),
    viewerReceipt(ctx.env.DB, actor, attempt.id),
  ]);
  if (!row || !receipt || receipt.outcome !== 'matched' || receipt.state !== 'ready')
    throw declined();
  const { checks, once } = await approvalChecks(ctx, actor, row, receipt);
  const reserved = req.presentation
    ? await profilePresentation(ctx, actor, req.presentation)
    : undefined;
  const proof = reserved?.proof;
  if (
    proof &&
    (proof.passId !== row.passId ||
      proof.operationKey !== req.idempotencyKey ||
      proof.actionId !== req.actionId ||
      proof.relationshipId !== row.relationshipId ||
      proof.subjectId !== row.subjectId ||
      proof.policyEpoch !== row.policyEpoch)
  )
    throw declined();
  const now = ctx.clock.now();
  req.profileAdmission = {
    passId: row.passId,
    checks: reserved ? [...checks, ...reserved.checks(now)] : checks,
  };
  req.onWinTables = [
    'profile_review_attempts',
    'profile_observations',
    ...(reserved ? [reserved.table] : []),
    ...(once ? ['profile_requests'] : []),
  ];
  req.onWin = (g, scanId, won) => {
    if (reserved) reserved.consume(g, ctx.clock.now(), won);
    g.update('profile_review_attempts', {
      where: { id: attempt.id, pass_id: row.passId, state: 'ready' },
      set: { state: 'used' },
      when: won,
    });
    g.assert('lineage', [exists('profile_review_attempts', { id: attempt.id, state: 'used' })], {
      when: won,
    });
    g.insertSelect(
      'profile_observations',
      ['pass_id', 'scan_id', 'view_id', 'created_at'],
      [row.passId, scanId, receipt.viewId, ctx.clock.now()],
      { when: won },
    );
    if (once) {
      g.update('profile_requests', {
        where: {
          id: row.requestId,
          pass_id: row.passId,
          state: 'approved',
          revision: row.requestRevision,
        },
        set: { state: 'used' },
        inc: ['revision'],
        when: won,
      });
      g.assert(
        'lineage',
        [
          exists('profile_requests', {
            id: row.requestId,
            state: 'used',
            revision: row.requestRevision + 1,
          }),
        ],
        { when: won },
      );
    }
  };
}
