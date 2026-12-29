import { exactlyOne } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { writePart } from '../../platform/authority-include.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import type { Review } from './repo-profile-checks.ts';
import { staffStopCheck, staffStopSql } from './repo-profile-staff-stop.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

export interface ProfileOverrideAttempt {
  id: string;
  passId: string;
  requestId: string;
  relationshipId: string;
  relationshipGeneration: number;
  policyEpoch: number;
  ownerGeneration: number;
  credentialGeneration: number;
  lifecycleGeneration: number;
  actorDigest: string;
  actionId: string;
  expiresAt: number;
  state: string;
  sourceKind: 'unknown' | 'code' | 'local' | 'shared';
  sourceId: string | null;
  sourceActionId: string | null;
}
export function profileOverrideAttempt(db: D1Database, actor: ScanActor, id: string) {
  return first<ProfileOverrideAttempt>(
    db,
    `SELECT id,pass_id AS passId,request_id AS requestId,
    relationship_id AS relationshipId,relationship_generation AS relationshipGeneration,policy_epoch AS policyEpoch,
    owner_generation AS ownerGeneration,credential_generation AS credentialGeneration,lifecycle_generation AS lifecycleGeneration,
    actor_digest AS actorDigest,action_id AS actionId,expires_at AS expiresAt,state,source_kind AS sourceKind,source_id AS sourceId,source_action_id AS sourceActionId
    FROM profile_review_attempts WHERE id=? AND org_id=? AND mode=? AND scanner_id=? AND session_id=?`,
    [id, actor.orgId, actor.mode, actor.scanner?.id, actor.scanningSession?.id],
  );
}
export async function insertProfileOverride(
  ctx: ServiceContext,
  actor: ScanActor,
  row: Review,
  attempt: ProfileOverrideAttempt,
  input: {
    id: string;
    key: string;
    expiresAt: number;
    permissionRevision: number;
    staffStop: boolean;
    actions: string;
    requestHash: string;
    bindingHash: string;
    summaryHash: string;
    summary: string;
  },
) {
  if (!actor.scanner || !actor.scanningSession || !actor.staff)
    throw new Error('Named staff required.');
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_override_start',
    target: row.passId,
    now,
    tables: ['scan_overrides', 'profile_override_approvals'],
    checks: [
      ...(input.staffStop ? [staffStopCheck(attempt.id, now)] : []),
      exactlyOne(
        'profile_desk_permissions',
        { staff_id: actor.staff.id, may_open: 1, revision: input.permissionRevision },
        undefined,
        'staff',
      ),
      tenantCheck(
        'lineage',
        `EXISTS (SELECT 1 FROM profile_review_attempts attempt JOIN profile_requests r
        ON r.org_id={org} AND r.mode={mode} AND r.pass_id=attempt.pass_id AND r.id=attempt.request_id
        JOIN passes p ON p.org_id={org} AND p.mode={mode} AND p.id=attempt.pass_id
        JOIN pass_profile_policy_epochs e ON e.org_id={org} AND e.mode={mode} AND e.pass_id=attempt.pass_id
        JOIN profile_relationships rel ON rel.org_id={org} AND rel.mode={mode} AND rel.pass_id=attempt.pass_id AND rel.id=attempt.relationship_id
        WHERE attempt.org_id={org} AND attempt.mode={mode} AND attempt.id=? AND attempt.pass_id=? AND attempt.actor_digest=?
          AND attempt.scanner_id=? AND attempt.session_id=? AND attempt.source_kind=? AND attempt.source_id IS ? AND attempt.state IN ('waiting','closed') AND attempt.expires_at>=?
          AND r.revision=? AND r.relationship_id=attempt.relationship_id AND r.relationship_generation=attempt.relationship_generation
          AND rel.relationship_generation=attempt.relationship_generation AND rel.ended_at IS NULL
          AND e.epoch=attempt.policy_epoch AND p.owner_generation=attempt.owner_generation
          AND p.credential_generation=attempt.credential_generation AND p.lifecycle_generation=attempt.lifecycle_generation AND p.deleted_at IS NULL)`,
        [
          attempt.id,
          row.passId,
          attempt.actorDigest,
          actor.scanner.id,
          actor.scanningSession.id,
          attempt.sourceKind,
          attempt.sourceId,
          input.expiresAt,
          row.requestRevision,
        ],
      ),
    ],
  });
  g.include(
    writePart(
      `INSERT INTO scan_overrides
    (id,org_id,mode,scanner_id,requester_staff_id,requester_auth_epoch,kind,request_hash,summary_hash,binding_hash,receipt,summary,needs,state,created_at,expires_at)
    SELECT ?,{org},{mode},?,s.id,s.auth_epoch,'act',?,?,?,'one pass review',?,'manager','open',?,?
    FROM scan_staff s WHERE s.org_id={org} AND s.id=? AND s.disabled_at IS NULL AND {grant} RETURNING id`,
      [
        input.id,
        actor.scanner.id,
        input.requestHash,
        input.summaryHash,
        input.bindingHash,
        input.summary,
        now,
        input.expiresAt,
        actor.staff.id,
      ],
    ),
  );
  g.insertSelect(
    'profile_override_approvals',
    [
      'override_id',
      'pass_id',
      'attempt_id',
      'request_id',
      'source_kind',
      'source_id',
      'relationship_id',
      'relationship_generation',
      'policy_epoch',
      'request_revision',
      'check_revision',
      'owner_generation',
      'credential_generation',
      'lifecycle_generation',
      'scanner_id',
      'session_id',
      'requester_staff_id',
      'actor_digest',
      'operation_key',
      'action_id',
      'allowed_actions',
      'permission_revision',
      'state',
      'created_at',
      'expires_at',
    ],
    [
      input.id,
      row.passId,
      attempt.id,
      attempt.requestId,
      attempt.sourceKind,
      attempt.sourceId,
      attempt.relationshipId,
      attempt.relationshipGeneration,
      attempt.policyEpoch,
      row.requestRevision,
      row.checkRevision ?? 0,
      attempt.ownerGeneration,
      attempt.credentialGeneration,
      attempt.lifecycleGeneration,
      actor.scanner.id,
      actor.scanningSession.id,
      actor.staff.id,
      attempt.actorDigest,
      input.key,
      attempt.actionId,
      input.actions,
      input.permissionRevision,
      'open',
      now,
      input.expiresAt,
    ],
  );
  await g.commit();
}
export function profileOverrideById(db: D1Database, actor: ScanActor, id: string) {
  return first<{
    state: string;
    expiresAt: number;
    requestHash: string;
    summary: string;
    sessionId: string;
  }>(
    db,
    `SELECT p.state,p.expires_at AS expiresAt,o.request_hash AS requestHash,o.summary,p.session_id AS sessionId
    FROM profile_override_approvals p JOIN scan_overrides o ON o.id=p.override_id
    WHERE p.org_id=? AND p.mode=? AND p.override_id=? AND p.scanner_id=?`,
    [actor.orgId, actor.mode, id, actor.scanner?.id],
  );
}
export function profileOverrideByKey(db: D1Database, actor: ScanActor, key: string) {
  return first<{
    id: string;
    state: string;
    expiresAt: number;
    requestHash: string;
    summary: string;
  }>(
    db,
    `SELECT p.override_id AS id,p.state,p.expires_at AS expiresAt,o.request_hash AS requestHash,o.summary
    FROM profile_override_approvals p JOIN scan_overrides o ON o.id=p.override_id
    WHERE p.org_id=? AND p.mode=? AND p.scanner_id=? AND p.session_id=? AND p.operation_key=?`,
    [actor.orgId, actor.mode, actor.scanner?.id, actor.scanningSession?.id, key],
  );
}
/** Re-read the manager's distinct profile permission and all held lineage in the granting batch. */
export function profileOverrideManagerCheck(
  id: string,
  managerId: string,
  now: number,
  caseId: string | null = null,
) {
  return tenantCheck(
    'staff',
    `EXISTS (SELECT 1 FROM profile_override_approvals v
    JOIN profile_review_attempts attempt ON attempt.org_id={org} AND attempt.mode={mode} AND attempt.pass_id=v.pass_id AND attempt.id=v.attempt_id
    JOIN profile_requests r ON r.org_id={org} AND r.mode={mode} AND r.pass_id=v.pass_id AND r.id=v.request_id
    JOIN pass_profile_policies pin ON pin.org_id={org} AND pin.mode={mode} AND pin.pass_id=r.pass_id AND pin.id=r.pass_policy_id
    JOIN profile_relationships rel ON rel.org_id={org} AND rel.mode={mode} AND rel.pass_id=v.pass_id AND rel.id=v.relationship_id
    LEFT JOIN profile_checks c ON c.org_id={org} AND c.mode={mode} AND c.subject_id=rel.subject_id AND c.family_id=pin.family_id AND c.action=pin.action AND c.recipient_id=json_extract(pin.terms_json,'$.recipientId')
    JOIN passes p ON p.org_id={org} AND p.mode={mode} AND p.id=v.pass_id
    JOIN pass_profile_policy_epochs e ON e.org_id={org} AND e.mode={mode} AND e.pass_id=v.pass_id
    JOIN profile_desk_permissions requester ON requester.org_id={org} AND requester.mode={mode} AND requester.staff_id=v.requester_staff_id
    JOIN profile_desk_permissions permission ON permission.org_id={org} AND permission.mode={mode} AND permission.staff_id=?
    JOIN scan_staff st ON st.id=permission.staff_id AND st.org_id={org}
    WHERE v.org_id={org} AND v.mode={mode} AND v.override_id=? AND v.state=? AND v.case_id IS ? AND MIN(v.expires_at,attempt.expires_at)>?
      AND json_array(requester.may_open,requester.revision=v.permission_revision,
        st.id<>v.requester_staff_id,st.role,st.disabled_at,permission.may_open,
        attempt.source_kind=v.source_kind,attempt.source_id IS v.source_id,attempt.state IN ('waiting','closed'),
        r.revision=v.request_revision,COALESCE(c.revision,0)=v.check_revision,
        (c.suppressed=1 OR (COALESCE(c.suppressed,0)=0 AND ${staffStopSql})),r.relationship_id=v.relationship_id,
        r.relationship_generation=v.relationship_generation,rel.relationship_generation=v.relationship_generation,rel.ended_at,
        e.epoch=v.policy_epoch,p.owner_generation=v.owner_generation,p.credential_generation=v.credential_generation,
        p.lifecycle_generation=v.lifecycle_generation,p.deleted_at)
        =json_array(1,1,1,'manager',NULL,1,1,1,1,1,1,
          1,1,1,1,NULL,1,1,1,1,NULL))`,
    [managerId, id, caseId ? 'opened' : 'open', caseId, now, now],
  );
}

export interface ProfileOverrideAuthority {
  overrideId: string;
  passId: string;
  requestId: string;
  sourceKind: 'code' | 'local' | 'shared';
  sourceId: string | null;
  managerId: string;
  managerEpoch: number;
  managerBadgeId: string;
  badgePassId: string;
  badgeCredentialGeneration: number;
  badgeLifecycleGeneration: number;
  configRevision: number;
  grantedAt: number;
  managerPermissionRevision: number;
  mayReset: number;
  maySkip: number;
  mayCard: number;
  operationKey: string;
  expiresAt: number;
}
export function profileOverrideAuthority(
  db: D1Database,
  actor: ScanActor,
  overrideId: string,
  caseId: string | null = null,
) {
  return first<ProfileOverrideAuthority>(
    db,
    `SELECT v.override_id AS overrideId,v.pass_id AS passId,v.request_id AS requestId,v.source_kind AS sourceKind,v.source_id AS sourceId,
    o.approver_staff_id AS managerId,o.approver_auth_epoch AS managerEpoch,o.approver_badge_id AS managerBadgeId,
    o.approver_pass_id AS badgePassId,o.approver_credential_gen AS badgeCredentialGeneration,
    o.approver_lifecycle_gen AS badgeLifecycleGeneration,o.config_revision AS configRevision,
    o.granted_at AS grantedAt,permission.revision AS managerPermissionRevision,permission.may_reset AS mayReset,permission.may_skip AS maySkip,permission.may_card AS mayCard,v.operation_key AS operationKey,
    MIN(v.expires_at,o.grant_expires_at,o.expires_at) AS expiresAt
    FROM profile_override_approvals v JOIN scan_overrides o ON o.id=v.override_id AND o.org_id=v.org_id AND o.mode=v.mode
    JOIN profile_desk_permissions permission ON permission.org_id=v.org_id AND permission.mode=v.mode AND permission.staff_id=o.approver_staff_id AND permission.may_open=1
    WHERE v.org_id=? AND v.mode=? AND v.override_id=? AND v.scanner_id=? AND v.session_id=? AND v.requester_staff_id=?
      AND v.state=? AND v.case_id IS ? AND o.state='granted' AND o.pin_kind='personal' AND o.approver_staff_id<>o.requester_staff_id
      AND (v.state='open' OR permission.revision=v.manager_permission_revision)`,
    [
      actor.orgId,
      actor.mode,
      overrideId,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
      caseId ? 'opened' : 'open',
      caseId,
    ],
  );
}

export function profileOverrideHandoff(db: D1Database, actor: ScanActor, challengeId: string) {
  return first<{ overrideId: string }>(
    db,
    `SELECT override_id AS overrideId FROM profile_override_handoffs
    WHERE org_id=? AND mode=? AND challenge_id=?`,
    [actor.orgId, actor.mode, challengeId],
  );
}

export function profileManagerCase(db: D1Database, actor: ScanActor, caseId: string) {
  return first<{ overrideId: string }>(
    db,
    `SELECT override_id AS overrideId FROM profile_desk_manager_cases WHERE org_id=? AND mode=? AND case_id=?`,
    [actor.orgId, actor.mode, caseId],
  );
}
