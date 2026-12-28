import type { SessionAuth } from '../../platform/auth.ts';
import { jobGrant } from '../../platform/authority.ts';
import { afterRead } from '../../platform/authority-after.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from './repo-access.ts';
import type { DecisionRequest } from './repo-decision-read.ts';

import { delegatedUntilSql } from './repo-delegation-sql.ts';

export interface Receipt extends DecisionRequest {
  scanId: string;
  sessionId: string | null;
  decisionId: string;
  checkRevision: number;
  fieldVersion: string;
  approvedAt: number;
  noticeDigest: string;
  committedAt: number;
}

// Present a completed Test receipt as used without rewriting the original decision.
export const receiptState = `CASE WHEN q.state='approved' AND t.required=0
  AND json_extract(t.terms_json,'$.purpose')='visit_receipt'
  AND json_extract(t.terms_json,'$.use')='once'
  AND EXISTS(SELECT 1 FROM profile_deliveries delivery
    WHERE delivery.org_id=q.org_id AND delivery.mode=q.mode AND delivery.pass_id=q.pass_id
      AND delivery.request_id=q.id AND delivery.decision_revision=q.revision
      AND delivery.status='captured')
  THEN 'used' ELSE q.state END`;

// A party receipt is tied to the guest's own unit, not the sponsor's pass.
const visitEvidence = `((mark.guest_unit_id IS NULL AND scan.pass_id=mark.pass_id)
      OR (mark.guest_unit_id IS NOT NULL AND EXISTS(
        SELECT 1 FROM admission_party_lines line
        JOIN admission_units unit ON unit.org_id=line.org_id AND unit.mode=line.mode
          AND unit.scope_id=line.scope_id AND unit.id=line.unit_id AND unit.source='pass'
        JOIN admission_visits visit ON visit.org_id=unit.org_id AND visit.mode=unit.mode
          AND visit.scope_id=unit.scope_id AND visit.unit_id=unit.id AND visit.visit_no=1 AND visit.entry_id=unit.id
        JOIN admission_preselections approval ON approval.org_id=line.org_id AND approval.mode=line.mode
          AND approval.scope_id=line.scope_id AND approval.id=line.approval_id AND approval.role='guest'
          AND approval.consumed_by=line.party_id AND approval.pass_id=unit.pass_id
        WHERE line.org_id=mark.org_id AND line.mode=mark.mode AND line.scope_id=scan.event_id
          AND line.party_id=scan.id AND line.role='guest' AND unit.id=mark.guest_unit_id
          AND unit.pass_id=mark.pass_id AND approval.relationship_id=mark.relationship_id
          AND approval.relationship_generation=mark.relationship_generation
          AND approval.scanner_id=scan.scanner_id AND approval.session_id=scan.session_id
          AND approval.operation_key=scan.idempotency_key)))`;

const eligible = `FROM profile_first_uses mark
  JOIN scans scan ON scan.id=mark.scan_id AND scan.org_id=mark.org_id AND scan.mode=mark.mode
    AND scan.state='done' AND scan.outcome='ok' AND scan.undone_by IS NULL
    AND scan.action_kind=mark.action AND scan.direction IS NOT 'out'
  JOIN passes p ON p.id=mark.pass_id AND p.org_id=mark.org_id AND p.mode=mark.mode
    AND p.owner_generation=mark.owner_generation AND p.credential_generation=mark.credential_generation
    AND p.lifecycle_generation=mark.lifecycle_generation AND p.status='active'
    AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.test_data_quarantined=0
  JOIN profile_relationships r ON r.id=mark.relationship_id AND r.pass_id=p.id AND r.subject_id=mark.subject_id
    AND r.relationship_generation=mark.relationship_generation AND r.owner_generation=p.owner_generation AND r.ended_at IS NULL
  JOIN subject_links link ON link.id=r.subject_link_id AND link.subject_id=r.subject_id AND link.ended_at IS NULL
  JOIN credential_subjects subject ON subject.id=link.subject_id AND subject.status='active'
  JOIN test_people person ON person.id=link.test_person_id AND person.status='active'
    AND person.recovery_epoch=mark.recovery_epoch AND person.profile_revision=mark.profile_revision
  JOIN users u ON u.id=person.user_id AND u.status='active' AND u.access_revision=mark.user_access_revision
  JOIN profile_requests req ON req.id=mark.request_id AND req.pass_id=p.id
  JOIN pass_profile_policy_epochs epoch ON epoch.pass_id=p.id AND epoch.epoch=mark.policy_epoch
  JOIN pass_profile_policies pin ON pin.id=req.pass_policy_id AND pin.pass_id=p.id AND pin.required=0
    AND pin.ask_at IN ('first_scan','when_added') AND pin.family_id=mark.family_id AND pin.action=mark.action
    AND json_extract(pin.terms_json,'$.recipientId')=mark.recipient_id
  JOIN profile_sharing_policies policy ON policy.policy_id=pin.policy_id AND policy.version=pin.policy_version
    AND policy.org_id=pin.org_id AND policy.mode=pin.mode AND policy.terms_json=pin.terms_json AND policy.retired_at IS NULL
  `;
const stillCurrent = `AND NOT EXISTS(SELECT 1 FROM profile_deliveries outbox WHERE outbox.request_id=req.id)
    AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=p.id AND x.state='pending')
    AND EXISTS(SELECT 1 FROM auth_identities identity WHERE identity.user_id=u.id AND identity.provider='pocketid')
    AND NOT EXISTS(SELECT 1 FROM scan_quarantine_exclusions quarantined WHERE quarantined.scan_id=scan.id)`;

const current = `${eligible}
  JOIN profile_checks family ON family.org_id=mark.org_id AND family.mode=mark.mode
    AND family.subject_id=r.subject_id AND family.family_id=mark.family_id
    AND family.recipient_id=mark.recipient_id AND family.action=mark.action
  JOIN profile_decisions d ON d.request_id=req.id AND COALESCE(d.beneficiary_user_id,d.actor_user_id)=u.id AND d.operation='accept'
    AND d.request_revision=req.revision AND d.check_revision<=family.revision AND (mark.decision_id IS NULL OR mark.decision_id=d.id)
  JOIN profile_grant_fields field ON field.decision_id=d.id AND field.request_id=req.id AND field.output='email'
    AND field.assurance='endpoint'
  WHERE mark.org_id=? AND mark.mode='test' AND mark.pass_id=? AND mark.cancelled_at IS NULL
    AND (d.delegation_id IS NULL OR (${delegatedUntilSql})>?)
    AND (pin.ask_at='first_scan' OR (mark.decision_id=d.id AND d.created_at<=mark.committed_at))
    AND req.state='approved' AND d.created_at+1000*json_extract(pin.terms_json,'$.durationSeconds')>?
    ${stillCurrent}`;

const pendingOffer = `${eligible}
    JOIN orgs org ON org.id=mark.org_id AND org.status='active'
    JOIN templates template ON template.id=p.template_id
    WHERE mark.mode='test' AND mark.cancelled_at IS NULL
      AND req.org_id=mark.org_id AND req.mode=mark.mode
      AND pin.org_id=mark.org_id AND pin.mode=mark.mode
      AND scan.session_id IS NOT NULL AND scan.scanner_id IS NOT NULL
      AND scan.at=mark.committed_at
      AND mark.guest_unit_id IS NULL AND scan.pass_id=mark.pass_id
      AND scan.actor_type='scanner' AND scan.approved_by IS NULL AND scan.override_of IS NULL
      AND (scan.via IS NULL OR scan.via='kiosk_scan')
      AND pin.ask_at='first_scan' AND mark.decision_id IS NULL AND req.state='pending'
      AND req.relationship_id=r.id AND req.relationship_generation=r.relationship_generation
      AND mark.committed_at+1000*json_extract(pin.terms_json,'$.durationSeconds')>?
      AND json_extract(pin.terms_json,'$.purpose')='visit_receipt'
      AND json_extract(pin.terms_json,'$.audienceId')='beneficiary'
      AND NOT EXISTS(SELECT 1 FROM profile_checks c WHERE c.org_id=mark.org_id AND c.mode=mark.mode
        AND c.subject_id=mark.subject_id AND c.family_id=mark.family_id AND c.recipient_id=mark.recipient_id
        AND c.action=mark.action AND (c.suppressed=1 OR c.required_lock=1))
      AND NOT EXISTS(SELECT 1 FROM profile_decisions decision WHERE decision.request_id=req.id)
      AND NOT EXISTS(SELECT 1 FROM profile_relationships other
        WHERE other.pass_id=p.id AND other.ended_at IS NULL AND other.id<>r.id)
      ${stillCurrent}`;

/** No profile values leave the winning grant. The response only needs the policy to validate its scope. */
export function receiptOfferRead(
  orgId: string,
  passId: string,
  scanId: string,
  scannerId: string,
  sessionId: string,
  now: number,
) {
  return afterRead(
    `SELECT pin.terms_json AS termsJson,mark.receipt_locator AS locator ${pendingOffer}
      AND mark.org_id=? AND mark.pass_id=? AND scan.id=? AND scan.scanner_id=? AND scan.session_id=?
      LIMIT 1`,
    [now, orgId, passId, scanId, scannerId, sessionId],
  );
}

export function pendingVisitReceipt(ctx: ServiceContext, session: SessionAuth, locator: string) {
  const now = ctx.clock.now();
  const guard = personalSessionGuard(session, now, false);
  return first<{
    requestId: string;
    passId: string;
    templateName: string;
    orgId: string;
    sessionId: string;
    termsJson: string;
  }>(
    ctx.env.DB,
    `SELECT req.id AS requestId,p.id AS passId,template.name AS templateName,
      mark.org_id AS orgId,scan.session_id AS sessionId,pin.terms_json AS termsJson
      ${pendingOffer}
      AND mark.receipt_locator=? AND mark.committed_at>? AND mark.committed_at<=?
      AND u.id=? AND ${guard.sql}`,
    [now, locator, now - 120_000, now, session.userId, ...guard.params],
  );
}

export function receipts(ctx: ServiceContext, orgId: string, passId: string) {
  return all<Receipt>(
    ctx.env.DB,
    `SELECT req.id,req.pass_id AS passId,req.org_id AS orgId,req.mode,
    pin.id AS passPolicyId,pin.terms_json AS termsJson,pin.ask_at AS askAt,pin.required,
    req.state,req.revision,r.id AS relationshipId,r.relationship_generation AS relationshipGeneration,
    p.owner_generation AS ownerGeneration,r.subject_id AS subjectId,link.id AS linkId,person.id AS profileId,
    epoch.epoch AS policyEpoch,scan.id AS scanId,scan.session_id AS sessionId,d.id AS decisionId,d.notice_digest AS noticeDigest,
    d.check_revision AS checkRevision,field.field_version AS fieldVersion,d.created_at AS approvedAt,
    mark.committed_at AS committedAt ${current} AND ${visitEvidence} LIMIT 16`,
    [orgId, passId, ctx.clock.now(), ctx.clock.now()],
  );
}

function scopeTenant(sql: string) {
  return sql
    .replace(/(\w+)\.org_id=\w+\.org_id/g, '$1.org_id={org}')
    .replace(/(\w+)\.mode=\w+\.mode/g, '$1.mode={mode}');
}

const checked = scopeTenant(current).replace(
  "mark.org_id=? AND mark.mode='test'",
  'mark.org_id={org} AND mark.mode={mode}',
);
const scopedEvidence = scopeTenant(visitEvidence);

/** Test capture has no external side effect. The same guarded batch owns the receipt and its outcome. */
export async function captureReceipt(ctx: ServiceContext, row: Receipt) {
  const now = ctx.clock.now();
  const id = ctx.ids.id();
  const g = jobGrant(ctx, {
    job: 'profile.first_use',
    purpose: 'org_mode.job.profile.first_use',
    orgId: row.orgId,
    mode: 'test',
    tables: ['profile_deliveries'],
    target: row.passId,
    checks: [
      // Keep the two assertions separate so the grant stays within D1's expression depth.
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM profile_first_uses mark JOIN scans scan ON scan.id=mark.scan_id
          AND scan.org_id={org} AND scan.mode={mode}
          WHERE mark.org_id={org} AND mark.mode={mode} AND mark.pass_id=? AND mark.request_id=?
            AND mark.scan_id=? AND ${scopedEvidence})`,
        [row.passId, row.id, row.scanId],
      ),
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 ${checked} AND req.id=? AND req.revision=? AND scan.id=?
      AND d.id=? AND d.notice_digest=? AND d.check_revision=? AND field.field_version=? AND pin.terms_json=?)`,
        [
          row.passId,
          now,
          now,
          row.id,
          row.revision,
          row.scanId,
          row.decisionId,
          row.noticeDigest,
          row.checkRevision,
          row.fieldVersion,
          row.termsJson,
        ],
      ),
    ],
  });
  g.insertSelect(
    'profile_deliveries',
    [
      'id',
      'pass_id',
      'request_id',
      'scan_id',
      'decision_id',
      'decision_revision',
      'check_revision',
      'field_version',
      'status',
      'created_at',
      'finished_at',
    ],
    [
      id,
      row.passId,
      row.id,
      row.scanId,
      row.decisionId,
      row.revision,
      row.checkRevision,
      row.fieldVersion,
      'captured',
      now,
      now,
    ],
  );
  g.assert('lineage', [
    exists('profile_deliveries', {
      id,
      request_id: row.id,
      scan_id: row.scanId,
      status: 'captured',
    }),
  ]);
  await g.commit();
}

export function readyReceipts(ctx: ServiceContext) {
  return all<{ orgId: string; passId: string }>(
    ctx.env.DB,
    `SELECT DISTINCT mark.org_id AS orgId,mark.pass_id AS passId
    FROM profile_first_uses mark JOIN profile_requests req ON req.id=mark.request_id AND req.state='approved'
    JOIN pass_profile_policies pin ON pin.id=req.pass_policy_id AND json_extract(pin.terms_json,'$.purpose')='visit_receipt'
    WHERE mark.cancelled_at IS NULL AND mark.committed_at>?
      AND NOT EXISTS(SELECT 1 FROM profile_deliveries sent WHERE sent.request_id=mark.request_id)
    ORDER BY mark.committed_at DESC LIMIT 20`,
    [ctx.clock.now() - 86400000],
  );
}
