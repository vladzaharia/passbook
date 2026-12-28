import type { ProfileOutcome } from '../../../shared/contracts/scan-profile-checks.ts';
import type { Check } from '../../platform/authority-checks.ts';
import {
  condCheck,
  exists,
  type GrantCond,
  tenantCheck,
  tenantSql,
} from '../../platform/authority-cond.ts';
import { gt } from '../../platform/authority-expr.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scopedDelegatedUntilSql } from '../people/repo-delegation-sql.ts';
import type { ScanActor } from './actor.ts';
import { type Review, reviewScope } from './repo-profile-checks.ts';
import { liveBindingSql } from './repo-staff-binding-check.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

export interface ViewerReceipt {
  id: string;
  viewId: string;
  attemptId: string;
  passId: string;
  requestId: string;
  decisionId: string;
  requestRevision: number;
  checkRevision: number;
  profileRevision: number;
  recoveryEpoch: number;
  userAccessRevision: number;
  staffId: string;
  staffAuthEpoch: number;
  scannerId: string;
  sessionId: string;
  historyZoneId: string | null;
  actorDigest: string;
  expiresAt: number;
  outcome: 'matched' | 'mismatch' | null;
  outcomeKey: string | null;
  state: 'waiting' | 'ready' | 'closed' | 'used';
  attemptExpiresAt: number;
  policyEpoch: number;
}

export function viewerReceipt(db: D1Database, actor: ScanActor, attemptId: string) {
  return first<ViewerReceipt>(
    db,
    `SELECT v.id,event.id AS viewId,v.attempt_id AS attemptId,v.pass_id AS passId,v.request_id AS requestId,v.decision_id AS decisionId,
      v.request_revision AS requestRevision,v.check_revision AS checkRevision,event.profile_revision AS profileRevision,
      v.recovery_epoch AS recoveryEpoch,v.user_access_revision AS userAccessRevision,v.staff_id AS staffId,
      v.staff_auth_epoch AS staffAuthEpoch,v.scanner_id AS scannerId,v.session_id AS sessionId,
      v.history_zone_id AS historyZoneId,v.actor_digest AS actorDigest,v.expires_at AS expiresAt,v.outcome,v.outcome_key AS outcomeKey,
      r.state,r.expires_at AS attemptExpiresAt,r.policy_epoch AS policyEpoch
     FROM profile_viewer_receipts v JOIN profile_review_attempts r ON r.id=v.attempt_id
     JOIN profile_access_events event ON event.viewer_receipt=v.id AND event.org_id=v.org_id AND event.mode=v.mode
       AND event.profile_revision=(SELECT MAX(ev.profile_revision) FROM profile_access_events ev WHERE ev.viewer_receipt=v.id)
     WHERE v.org_id=? AND v.mode=? AND v.attempt_id=?`,
    [actor.orgId, actor.mode, attemptId],
  );
}

export function grantFields(db: D1Database, actor: ScanActor, decisionId: string) {
  return all<{ output: string; version: string; assurance: string }>(
    db,
    `SELECT output,field_version AS version,assurance FROM profile_grant_fields
     WHERE org_id=? AND mode=? AND decision_id=? ORDER BY output`,
    [actor.orgId, actor.mode, decisionId],
  );
}

export function receiptConditions(
  row: Review,
  v: ViewerReceipt,
  now: number,
  digest: string,
  fields: { output: string; version: string; assurance: string }[],
  once: boolean,
): [GrantCond, GrantCond, GrantCond] {
  const binding = liveBindingSql('s', 'st', now);
  const proof = JSON.stringify([
    row.requestId,
    row.relationshipId,
    row.relationshipGeneration,
    row.ownerGeneration,
    row.credentialGeneration,
    row.lifecycleGeneration,
    row.subjectId,
    row.requestRevision,
    row.checkRevision,
    row.decisionId,
    row.profileRevision,
    row.recoveryEpoch,
    row.actorUserId,
    row.userAccessRevision,
    row.policyEpoch,
    row.profileId,
    row.linkId,
    digest,
    v.id,
    v.viewId,
    v.attemptId,
    v.actorDigest,
    v.state,
    v.outcome,
  ]);
  return [
    tenantSql(
      `EXISTS (SELECT 1 ${reviewScope}
      AND req.state='approved' AND d.id IS NOT NULL
      AND d.session_id_hash IS NOT NULL
      AND (d.delegation_id IS NULL OR (${scopedDelegatedUntilSql})>?)
      ${
        once
          ? `AND EXISTS (SELECT 1 FROM sessions customer WHERE customer.id_hash=d.session_id_hash
        AND customer.user_id=d.actor_user_id AND customer.amr='oidc' AND customer.client='web'
        AND customer.scope_org_id IS NULL AND customer.revoked_at IS NULL
        AND customer.expires_at>? AND customer.idle_expires_at>?
        AND EXISTS (SELECT 1 FROM auth_identities identity WHERE identity.user_id=d.actor_user_id AND identity.provider='pocketid'
          AND identity.created_at<=customer.created_at))`
          : ''
      }
      AND EXISTS(SELECT 1 FROM profile_viewer_receipts v
        LEFT JOIN profile_review_locations site ON site.session_id=v.session_id AND site.org_id={org}
          AND site.mode={mode} AND site.zone_id=v.history_zone_id
        JOIN profile_review_attempts t ON t.id=v.attempt_id AND v.history_zone_id IS site.zone_id
        JOIN profile_access_events ev ON ev.viewer_receipt=v.id AND ev.profile_revision=person.profile_revision
          AND ev.org_id={org} AND ev.mode={mode}
        WHERE v.org_id={org} AND v.mode={mode} AND v.pass_id=p.id AND v.request_id=req.id
        AND v.decision_id=d.id AND t.expires_at>? AND t.request_id=req.id
        AND t.relationship_id=r.id AND t.relationship_generation=r.relationship_generation
        AND t.owner_generation=p.owner_generation AND t.credential_generation=p.credential_generation
        AND t.lifecycle_generation=p.lifecycle_generation AND t.policy_epoch=e.epoch
        AND (v.profile_revision=person.profile_revision OR
          (v.profile_revision<person.profile_revision AND ev.use_kind='refresh'
           AND json_extract(pin.terms_json,'$.use')='ongoing' AND json_extract(pin.terms_json,'$.updates')='follow_updates'))
        AND v.recovery_epoch=person.recovery_epoch
        AND v.user_access_revision=u.access_revision AND v.request_revision=req.revision
        AND v.check_revision=d.check_revision AND
        json_array(req.id,r.id,r.relationship_generation,p.owner_generation,p.credential_generation,
          p.lifecycle_generation,r.subject_id,req.revision,d.check_revision,d.id,person.profile_revision,person.recovery_epoch,
          u.id,u.access_revision,e.epoch,person.id,l.id,d.notice_digest,v.id,ev.id,t.id,v.actor_digest,t.state,v.outcome)=?)
      AND (SELECT json_group_array(json_array(output,field_version,assurance))
        FROM (SELECT f.output,f.field_version,f.assurance FROM profile_grant_fields f
          WHERE f.org_id={org} AND f.mode={mode} AND f.pass_id=p.id AND f.request_id=req.id
            AND f.decision_id=d.id ORDER BY f.output))=?)`,
      [
        row.passId,
        now,
        ...(once ? [now, now] : []),
        now,
        proof,
        JSON.stringify(fields.map((f) => [f.output, f.version, f.assurance])),
      ],
    ),
    tenantSql(
      `EXISTS (SELECT 1 FROM scanners s JOIN scan_staff st ON st.id=s.staff_id
       JOIN scanning_devices sd ON sd.scanner_id=s.id AND sd.session_id=?
       JOIN scanning_sessions ss ON ss.id=sd.session_id AND ss.status='active'
       WHERE s.id=? AND s.org_id={org} AND s.mode={mode} AND s.revoked_at IS NULL AND s.expires_at>?
       AND st.id=? AND st.auth_epoch=? AND st.role IN ('manager','desk') AND ${binding.sql})`,
      [v.sessionId, v.scannerId, now, v.staffId, v.staffAuthEpoch, ...binding.params],
    ),
    // Keep the transfer check in this grant but outside the nested lineage assertion (D1 depth).
    tenantSql(
      `EXISTS (SELECT 1 FROM profile_decisions d
        JOIN profile_review_attempts t ON t.id=? AND t.request_id=d.request_id
        WHERE d.org_id={org} AND d.mode={mode} AND d.id=? AND d.pass_id=?
        AND (d.return_attempt IS NULL OR d.return_attempt=t.id OR
          ${once ? '' : 'EXISTS(SELECT 1 FROM profile_completed_returns done WHERE done.decision_id=d.id) OR'}
          EXISTS(SELECT 1 FROM profile_lobby_returns lobby WHERE lobby.decision_id=d.id
            AND lobby.session_id=t.session_id AND lobby.expires_at>? AND t.created_at>=lobby.authorized_at)))`,
      [v.attemptId, v.decisionId, row.passId, now],
    ),
  ];
}

export function boundReceipt(
  row: Review,
  v: ViewerReceipt,
  now: number,
  digest: string,
  fields: { output: string; version: string; assurance: string }[],
  once: boolean,
): Check[] {
  const [review, staff, handoff] = receiptConditions(row, v, now, digest, fields, once);
  return [condCheck('lineage', review), condCheck('staff', staff), condCheck('lineage', handoff)];
}

export async function commitOutcome(
  ctx: ServiceContext,
  actor: ScanActor,
  row: Review,
  v: ViewerReceipt,
  input: ProfileOutcome,
  checks: Check[],
) {
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_outcome',
    now,
    target: row.passId,
    tables: ['profile_viewer_receipts', 'profile_review_attempts'],
    checks: [
      ...checks,
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM profile_viewer_receipts v
      WHERE v.org_id={org} AND v.mode={mode} AND v.id=? AND v.expires_at>?)`,
        [v.id, now],
      ),
    ],
  });
  g.update('profile_viewer_receipts', {
    where: {
      id: v.id,
      attempt_id: v.attemptId,
      decision_id: v.decisionId,
      outcome: null,
      expires_at: gt(now),
    },
    set: { outcome: input.outcome, outcome_key: input.idempotencyKey, recorded_at: now },
  });
  g.update('profile_review_attempts', {
    where: {
      id: v.attemptId,
      pass_id: row.passId,
      request_id: row.requestId,
      state: 'waiting',
      expires_at: gt(now),
    },
    set: { state: input.outcome === 'matched' ? 'ready' : 'closed' },
  });
  g.assert('lineage', [
    exists('profile_viewer_receipts', {
      id: v.id,
      outcome: input.outcome,
      outcome_key: input.idempotencyKey,
    }),
    exists('profile_review_attempts', {
      id: v.attemptId,
      state: input.outcome === 'matched' ? 'ready' : 'closed',
    }),
  ]);
  await g.commit();
}
