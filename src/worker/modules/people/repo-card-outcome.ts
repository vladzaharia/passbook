import type { CardOnlyOutcome } from '../../../shared/contracts/scan-card-only.ts';
import { grantedBatch } from '../../platform/authority-batch.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { kioskCardOutcomeGuard } from '../kiosk/repo-profile-desk-card.ts';
import type { ScanActor } from '../scan/actor.ts';
import type { Review } from '../scan/repo-profile-checks.ts';
import { scanAuditActor, scanWriteGrant } from '../scan/scan-write-grant.ts';
import type { cardReview } from './card-outcome.ts';
import type { CardAssignment } from './repo-exceptions.ts';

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

export function cardReceipt(
  db: D1Database,
  actor: ScanActor,
  device: { scannerId: string; sessionId: string; staffId: string },
  digest: string,
  id: string,
  now: number,
) {
  return first<Receipt>(
    db,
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
}

export function cardReceiptCheck(row: Review, receipt: Receipt, digest: string, now: number) {
  const id = receipt.id;
  return tenantCheck(
    'lineage',
    `EXISTS(SELECT 1 FROM profile_card_views v JOIN profile_card_details d ON d.id=v.record_id
      WHERE v.org_id={org} AND v.mode={mode} AND v.id=? AND v.pass_id=? AND d.pass_id=v.pass_id
      AND d.org_id={org} AND d.mode={mode} AND v.used_at IS NULL AND v.expires_at>?
      AND d.ended_at IS NULL AND d.expires_at>?
      AND json_array(v.record_id,v.actor_digest,v.outcome,v.operation_key,v.action_id,
        d.request_id,d.check_revision,d.request_revision,d.policy_epoch,d.relationship_id,d.relationship_generation,
        d.owner_generation,d.credential_generation,d.lifecycle_generation,d.assignment_id,d.assignment_generation,d.binding_id)=?)`,
    [
      id,
      row.passId,
      now,
      now,
      JSON.stringify([
        receipt.recordId,
        digest,
        receipt.outcome,
        receipt.operationKey,
        receipt.actionId,
        row.requestId,
        row.checkRevision ?? 0,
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
      ]),
    ],
  );
}

export async function writeCardOutcome(
  ctx: ServiceContext,
  actor: ScanActor,
  input: CardOnlyOutcome,
  { receipt, checks, device, now, kiosk }: Awaited<ReturnType<typeof cardReview>>,
) {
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
  if (kiosk)
    await grantedBatch(ctx.env.DB, [
      kioskCardOutcomeGuard(ctx, actor, kiosk, receipt.caseId, receipt.id, now),
      g,
    ]);
  else await g.commit();
}
