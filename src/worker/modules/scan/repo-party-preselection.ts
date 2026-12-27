import type { AdmissionPreview } from '../../../shared/contracts/scan-parties.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { rawCheck } from '../../platform/authority-checks.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from '../people/repo-access.ts';

interface Target {
  orgId: string;
  event: string;
  device: string;
  relationshipId: string;
  relationshipGeneration: number;
  ownerGeneration: number;
  credentialGeneration: number;
  lifecycleGeneration: number;
  profileRevision: number;
  recoveryEpoch: number;
  userAccessRevision: number;
  scannerGeneration: number;
  sessionGeneration: number;
  eventGeneration: number;
  allowanceId: string | null;
  allowanceRevision: number | null;
  remaining: number;
  visitLimit: number;
  places: number;
  arrivals: number;
  closesAt: number;
}

const targetScope = `FROM admission_scopes a
  JOIN scan_events e ON e.id=a.id AND e.org_id=a.org_id AND e.mode=a.mode AND e.archived_at IS NULL
  JOIN scanners s ON s.org_id=a.org_id AND s.mode=a.mode AND s.device_role='scan'
    AND s.revoked_at IS NULL AND s.expires_at>?
  JOIN scanning_devices sd ON sd.scanner_id=s.id
  JOIN scanning_sessions ss ON ss.id=sd.session_id AND ss.org_id=a.org_id AND ss.mode=a.mode AND ss.status='active'
  JOIN scan_event_templates t ON t.event_id=e.id
  JOIN passes p ON p.org_id=a.org_id AND p.mode=a.mode AND p.template_id=t.template_id
    AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.status='active' AND p.profile_required=0
    AND p.test_data_quarantined=0
  JOIN profile_relationships r ON r.org_id=p.org_id AND r.mode=p.mode AND r.pass_id=p.id
    AND r.owner_generation=p.owner_generation AND r.ended_at IS NULL
  JOIN subject_links link ON link.id=r.subject_link_id AND link.subject_id=r.subject_id AND link.ended_at IS NULL
  JOIN credential_subjects subject ON subject.id=link.subject_id AND subject.status='active'
  JOIN test_people person ON person.id=link.test_person_id AND person.status='active'
  JOIN users u ON u.id=person.user_id AND u.status='active'
  JOIN admission_capacity places ON places.scope_id=a.id AND places.dimension='places'
  JOIN admission_capacity arrivals ON arrivals.scope_id=a.id AND arrivals.dimension='arrivals'
  LEFT JOIN membership_admission_rules rule ON rule.scope_id=a.id AND rule.sponsor_pass_id=p.id
  LEFT JOIN membership_allowances allowance ON allowance.rule_id=rule.id AND allowance.from_ms<=? AND allowance.until_ms>?
  WHERE a.id=? AND a.mode='test' AND a.opens_at<=? AND a.closes_at>? AND s.id=? AND ss.id=? AND p.id=? AND u.id=?
    AND json_extract(ss.accepts,'$.eventId')=a.id
    AND NOT EXISTS(SELECT 1 FROM admission_units existing WHERE existing.scope_id=a.id AND existing.pass_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=p.id AND x.state='pending')
    AND (SELECT count(*) FROM profile_relationships x WHERE x.pass_id=p.id AND x.ended_at IS NULL)=1`;

const grantScope = targetScope
  .replace(/(\w+)\.org_id=\w+\.org_id/g, '$1.org_id={org}')
  .replace(/(\w+)\.mode=\w+\.mode/g, '$1.mode={mode}')
  .replace("a.mode='test'", 'a.mode={mode}')
  .replace(/\ba\b/g, 'scopeRow');

function targetParams(input: AdmissionPreview, now: number) {
  return [
    now,
    now,
    now,
    input.scopeId,
    now,
    now,
    input.scannerId,
    input.sessionId,
    input.passId,
    input.expectedUserId,
  ];
}

export async function preselectionTarget(
  db: D1Database,
  session: SessionAuth,
  input: AdmissionPreview,
  now: number,
) {
  const guard = personalSessionGuard(session, now, true);
  return first<Target>(
    db,
    `SELECT a.org_id AS orgId,e.name AS event,s.name AS device,
    r.id AS relationshipId,r.relationship_generation AS relationshipGeneration,
    p.owner_generation AS ownerGeneration,p.credential_generation AS credentialGeneration,p.lifecycle_generation AS lifecycleGeneration,
    person.profile_revision AS profileRevision,person.recovery_epoch AS recoveryEpoch,u.access_revision AS userAccessRevision,
    s.config_epoch AS scannerGeneration,ss.config_epoch AS sessionGeneration,e.config_epoch AS eventGeneration,
    allowance.id AS allowanceId,allowance.revision AS allowanceRevision,
    COALESCE(allowance.issued-allowance.used-allowance.delegated,0) AS remaining,rule.visit_guest_max AS visitLimit,
    places.maximum-places.committed-places.delegated AS places,arrivals.maximum-arrivals.committed-arrivals.delegated AS arrivals,
    a.closes_at AS closesAt ${targetScope} AND ${guard.sql}`,
    [...targetParams(input, now), ...guard.params],
  );
}

export async function consentedGuests(
  db: D1Database,
  target: Target,
  input: AdmissionPreview,
  ids: string[],
  now: number,
) {
  if (!ids.length) return [];
  return all<{ id: string; expiresAt: number; passId: string }>(
    db,
    `SELECT x.id,x.expires_at AS expiresAt,x.pass_id AS passId
    FROM admission_preselections x JOIN ticket_reservations ticket ON ticket.scope_id=x.scope_id AND ticket.pass_id=x.pass_id
      AND ticket.state='held' AND (ticket.expires_at IS NULL OR ticket.expires_at>?)
    WHERE x.org_id=? AND x.mode='test' AND x.scope_id=? AND x.scanner_id=? AND x.session_id=?
      AND x.operation_key=? AND x.role='guest' AND x.pass_id<>? AND x.revoked_at IS NULL AND x.consumed_by IS NULL
      AND x.expires_at>? AND x.id IN (SELECT value FROM json_each(?)) ORDER BY x.id`,
    [
      now,
      target.orgId,
      input.scopeId,
      input.scannerId,
      input.sessionId,
      input.operationKey,
      input.passId,
      now,
      JSON.stringify(ids),
    ],
  );
}

export async function savePreselection(
  ctx: ServiceContext,
  session: SessionAuth,
  input: AdmissionPreview,
  target: Target,
  guests: { id: string }[],
  approval: { id: string; expiresAt: number; digest: string },
) {
  const now = ctx.clock.now();
  const auth = personalSessionGuard(session, now, true);
  const included = input.role === 'member' ? input.included : 0;
  const g = grant(ctx, {
    purpose: 'org_mode.profile.party',
    target: input.passId,
    tables: ['admission_preselections'],
    principal: {
      kind: 'profile',
      userId: session.userId,
      sessionIdHash: session.sessionId,
      orgId: target.orgId,
      mode: 'test',
      passId: input.passId,
      ownerGeneration: target.ownerGeneration,
      admission: {
        relationshipId: target.relationshipId,
        generation: target.relationshipGeneration,
        approvalId: approval.id,
      },
    },
    checks: [
      rawCheck('actor', auth.sql, auth.params),
      tenantCheck(
        'lineage',
        `EXISTS (SELECT 1 ${grantScope}
        AND scopeRow.org_id={org} AND scopeRow.mode={mode} AND r.id=? AND r.relationship_generation=?
        AND p.owner_generation=? AND p.credential_generation=? AND p.lifecycle_generation=?
        AND person.profile_revision=? AND person.recovery_epoch=? AND u.access_revision=?
        AND s.config_epoch=? AND ss.config_epoch=? AND e.config_epoch=?
        AND allowance.id IS ? AND allowance.revision IS ?)`,
        [
          ...targetParams(input, now),
          target.relationshipId,
          target.relationshipGeneration,
          target.ownerGeneration,
          target.credentialGeneration,
          target.lifecycleGeneration,
          target.profileRevision,
          target.recoveryEpoch,
          target.userAccessRevision,
          target.scannerGeneration,
          target.sessionGeneration,
          target.eventGeneration,
          target.allowanceId,
          target.allowanceRevision,
        ],
      ),
    ],
  });
  g.insertSelect(
    'admission_preselections',
    [
      'id',
      'scope_id',
      'scanner_id',
      'session_id',
      'pass_id',
      'user_id',
      'session_id_hash',
      'relationship_id',
      'relationship_generation',
      'owner_generation',
      'credential_generation',
      'lifecycle_generation',
      'profile_revision',
      'recovery_epoch',
      'user_access_revision',
      'scanner_generation',
      'session_generation',
      'event_generation',
      'operation_key',
      'guest_approvals',
      'role',
      'included_count',
      'allowance_id',
      'allowance_revision',
      'plan_digest',
      'created_at',
      'expires_at',
    ],
    [
      approval.id,
      input.scopeId,
      input.scannerId,
      input.sessionId,
      input.passId,
      session.userId,
      session.sessionId,
      target.relationshipId,
      target.relationshipGeneration,
      target.ownerGeneration,
      target.credentialGeneration,
      target.lifecycleGeneration,
      target.profileRevision,
      target.recoveryEpoch,
      target.userAccessRevision,
      target.scannerGeneration,
      target.sessionGeneration,
      target.eventGeneration,
      input.operationKey,
      JSON.stringify(guests.map((g) => g.id)),
      input.role,
      included,
      included ? target.allowanceId : null,
      included ? target.allowanceRevision : null,
      approval.digest,
      now,
      approval.expiresAt,
    ],
  );
  g.assert('lineage', [
    exists('admission_preselections', { id: approval.id, pass_id: input.passId }),
  ]);
  await g.commit();
}

export async function revokePreselection(ctx: ServiceContext, session: SessionAuth, id: string) {
  const now = ctx.clock.now();
  const guard = personalSessionGuard(session, now, true);
  const row = await first<{
    orgId: string;
    passId: string;
    relationshipId: string;
    generation: number;
    ownerGeneration: number;
  }>(
    ctx.env.DB,
    `SELECT org_id AS orgId,pass_id AS passId,relationship_id AS relationshipId,
      relationship_generation AS generation,owner_generation AS ownerGeneration
      FROM admission_preselections WHERE id=? AND user_id=? AND consumed_by IS NULL AND revoked_at IS NULL AND ${guard.sql}`,
    [id, session.userId, ...guard.params],
  );
  if (!row) return false;
  const g = grant(ctx, {
    purpose: 'org_mode.profile.party_revoke',
    target: row.passId,
    tables: ['admission_preselections'],
    principal: {
      kind: 'profile',
      userId: session.userId,
      sessionIdHash: session.sessionId,
      orgId: row.orgId,
      mode: 'test',
      passId: row.passId,
      ownerGeneration: row.ownerGeneration,
      admission: { relationshipId: row.relationshipId, generation: row.generation, approvalId: id },
    },
    checks: [rawCheck('actor', guard.sql, guard.params)],
  });
  g.update('admission_preselections', {
    where: {
      id,
      pass_id: row.passId,
      user_id: session.userId,
      relationship_id: row.relationshipId,
      relationship_generation: row.generation,
      consumed_by: null,
      revoked_at: null,
    },
    set: { revoked_at: now },
  });
  g.assert('lineage', [exists('admission_preselections', { id, revoked_at: now })]);
  await g.commit();
  return true;
}
