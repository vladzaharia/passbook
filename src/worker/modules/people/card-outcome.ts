import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { CardOnlyOutcome } from '../../../shared/contracts/scan-card-only.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { ScanActor } from '../scan/actor.ts';
import { profileActorDigest } from '../scan/profile-scanner.ts';
import { reviewOf } from '../scan/repo-profile-checks.ts';
import { scanAuditActor, scanWriteGrant } from '../scan/scan-write-grant.ts';
import { requireCardManager } from './card-only.ts';
import {
  type CardAssignment,
  cardCaseCheck,
  currentCard,
  currentCardReview,
} from './repo-exceptions.ts';

interface Receipt extends CardAssignment {
  id: string;
  passId: string;
  requestId: string;
  caseId: string;
  presentationId: string;
  revision: number;
  operationKey: string;
  actionId: string;
  expiresAt: number;
  outcome: 'matched' | 'mismatch' | null;
  outcomeKey: string | null;
  recordId: string;
}

const changed = () => new ConflictError('Start a new card review.', 'CARD_REVIEW_CHANGED');

export async function cardReview(ctx: ServiceContext, actor: ScanActor, id: string) {
  const now = ctx.clock.now();
  const device = requireCardManager(actor);
  const digest = await profileActorDigest(actor);
  const receipt = await first<Receipt>(
    ctx.env.DB,
    `SELECT v.id,v.pass_id AS passId,v.case_id AS caseId,
    v.outcome,v.outcome_key AS outcomeKey,v.operation_key AS operationKey,v.action_id AS actionId,v.expires_at AS expiresAt,
    d.id AS recordId,d.request_id AS requestId,d.binding_id AS bindingId,d.assignment_id AS assignmentId,
    d.assignment_generation AS generation,d.credential_id AS credentialId,environment.system,tag.hint,
    present.id AS presentationId,desk.revision
    FROM profile_card_views v JOIN profile_card_details d ON d.id=v.record_id AND d.ended_at IS NULL AND d.expires_at>?
    JOIN carrier_environments environment ON environment.id=d.credential_id
    JOIN nfc_tags tag ON tag.id=environment.tag_id
    JOIN profile_desk_cases desk ON desk.id=v.case_id AND desk.state='resolved'
    JOIN profile_desk_presentations present ON present.case_id=desk.id AND present.consumed_at IS NOT NULL
    WHERE v.org_id=? AND v.mode=? AND v.id=? AND v.scanner_id=? AND v.session_id=? AND v.staff_id=?
    AND v.actor_digest=? AND v.expires_at>? AND v.used_at IS NULL`,
    [
      now,
      actor.orgId,
      actor.mode,
      id,
      device.scannerId,
      device.sessionId,
      device.staffId,
      digest,
      now,
    ],
  );
  if (!receipt) throw changed();
  const row = await reviewOf(ctx.env.DB, actor, receipt.passId);
  if (row?.suppressed !== 1 || row.requestId !== receipt.requestId) throw changed();
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  if (!policy.cardOnly || policy.cardOnly.notAfter < receipt.expiresAt) throw changed();
  const checks = [
    currentCardReview(row),
    currentCard(row, receipt),
    cardCaseCheck(row, receipt.caseId, receipt.presentationId, digest, receipt.revision, now, true),
    tenantCheck(
      'lineage',
      `EXISTS(SELECT 1 FROM profile_card_views v JOIN profile_card_details d ON d.id=v.record_id
      WHERE v.org_id={org} AND v.mode={mode} AND v.id=? AND v.pass_id=? AND v.record_id=? AND v.actor_digest=?
      AND v.used_at IS NULL AND v.expires_at>? AND v.outcome IS ? AND v.operation_key=? AND v.action_id=?
      AND d.request_id=? AND d.check_revision=? AND d.request_revision=? AND d.policy_epoch=?
      AND d.relationship_id=? AND d.relationship_generation=? AND d.owner_generation=? AND d.credential_generation=?
      AND d.lifecycle_generation=? AND d.assignment_id=? AND d.assignment_generation=? AND d.binding_id=?
      AND d.ended_at IS NULL AND d.expires_at>?)`,
      [
        id,
        row.passId,
        receipt.recordId,
        digest,
        now,
        receipt.outcome,
        receipt.operationKey,
        receipt.actionId,
        row.requestId,
        row.checkRevision,
        row.requestRevision,
        row.policyEpoch,
        row.relationshipId,
        row.relationshipGeneration,
        row.ownerGeneration,
        row.credentialGeneration,
        row.lifecycleGeneration,
        receipt.assignmentId,
        receipt.generation,
        receipt.bindingId,
        now,
      ],
    ),
  ];
  return { receipt, checks, device, now };
}

export async function recordCardOutcome(
  ctx: ServiceContext,
  actor: ScanActor,
  input: CardOnlyOutcome,
) {
  const { receipt, checks, device, now } = await cardReview(ctx, actor, input.receiptId);
  if (receipt.outcome !== null) throw changed();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.card_outcome',
    target: receipt.passId,
    now,
    tables: ['profile_card_views'],
    checks,
  });
  g.update('profile_card_views', {
    where: { id: receipt.id, pass_id: receipt.passId, outcome: null, used_at: null },
    set: { outcome: input.outcome, outcome_key: input.idempotencyKey },
    require: 'one',
  });
  g.add(
    grantedAudit(g, ctx, {
      orgId: actor.orgId,
      ...scanAuditActor(actor),
      action: 'scan.profile_desk.card_outcome',
      targetType: 'profile_desk_case',
      targetId: receipt.caseId,
      detail: { staffId: device.staffId },
    }),
  );
  await g.commit();
  return input.outcome === 'matched'
    ? { step: 'continue' as const, continuation: receipt.id }
    : { step: 'desk' as const };
}
