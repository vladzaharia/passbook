import { exactlyOne } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { gt } from '../../platform/authority-expr.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { ScanActor } from '../scan/actor.ts';
import { currentReview, type Review } from '../scan/repo-profile-checks.ts';
import type { Found } from '../scan/resolve.ts';
import { scanAuditActor, scanWriteGrant } from '../scan/scan-write-grant.ts';
import type { DeskPermission } from './repo-desk-challenge.ts';
import type { OpenProof } from './repo-desk-open.ts';

export interface ResolveCase {
  id: string;
  passId: string;
  requestId: string;
  proofId: string;
  challengeId: string;
  revision: number;
  openKey: string;
  actionId: string;
  admissionOperationKey: string;
  createdAt: number;
  expiresAt: number;
}
export function resolveCaseOf(
  db: D1Database,
  actor: ScanActor,
  caseId: string,
  presentationId: string,
  digest: string,
  now: number,
) {
  return first<ResolveCase>(
    db,
    `SELECT c.id,c.pass_id AS passId,c.request_id AS requestId,c.proof_id AS proofId,
      proof.challenge_id AS challengeId,c.revision,c.operation_key AS openKey,c.action_id AS actionId,
      c.admission_operation_key AS admissionOperationKey,c.created_at AS createdAt,c.expires_at AS expiresAt
    FROM profile_desk_cases c JOIN profile_desk_proofs proof ON proof.org_id=c.org_id AND proof.mode=c.mode AND proof.pass_id=c.pass_id AND proof.id=c.proof_id
    JOIN profile_desk_presentations p ON p.org_id=c.org_id AND p.mode=c.mode AND p.pass_id=c.pass_id AND p.case_id=c.id
    WHERE c.org_id=? AND c.mode=? AND c.id=? AND p.id=? AND c.scanner_id=? AND c.session_id=? AND c.staff_id=?
      AND c.actor_digest=? AND c.state='open' AND c.expires_at>? AND p.consumed_at IS NULL AND p.expires_at>?`,
    [
      actor.orgId,
      actor.mode,
      caseId,
      presentationId,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
      digest,
      now,
      now,
    ],
  );
}
export function priorDeskResolution(db: D1Database, actor: ScanActor, key: string) {
  return first<{
    requestDigest: string;
    caseId: string;
    revision: number;
    action: 'reset' | 'skip';
    continuation: string | null;
    expiresAt: number | null;
    usedAt: number | null;
    invitationId: string | null;
    invitationState: string | null;
    invitationExpiry: number | null;
  }>(
    db,
    `SELECT e.request_digest AS requestDigest,e.case_id AS caseId,e.case_revision AS revision,e.action,
    (SELECT i.id FROM profile_reset_invitations i WHERE i.event_id=e.id) AS invitationId,
    (SELECT i.state FROM profile_reset_invitations i WHERE i.event_id=e.id) AS invitationState,
    (SELECT i.expires_at FROM profile_reset_invitations i WHERE i.event_id=e.id) AS invitationExpiry,
    (SELECT x.id FROM profile_check_exceptions x WHERE x.event_id=e.id) AS continuation,
    (SELECT x.expires_at FROM profile_check_exceptions x WHERE x.event_id=e.id) AS expiresAt,
    (SELECT x.used_at FROM profile_check_exceptions x WHERE x.event_id=e.id) AS usedAt FROM profile_desk_events e
    WHERE e.org_id=? AND e.mode=? AND e.scanner_id=? AND e.session_id=? AND e.staff_id=? AND e.operation_key=? AND e.action IN ('reset','skip')`,
    [actor.orgId, actor.mode, actor.scanner?.id, actor.scanningSession?.id, actor.staff?.id, key],
  );
}

export async function resolveDeskWrite(
  ctx: ServiceContext,
  actor: ScanActor,
  found: Found,
  row: Review,
  proof: OpenProof,
  permission: DeskPermission,
  scope: ResolveCase,
  input: {
    presentationId: string;
    eventId: string;
    resultId: string;
    key: string;
    requestDigest: string;
    actorDigest: string;
    action: 'reset' | 'skip';
    expiresAt: number;
    noticeDigest: string;
  },
) {
  const now = ctx.clock.now();
  const scanner = actor.scanner;
  const session = actor.scanningSession;
  const staff = actor.staff;
  if (!scanner || !session || !staff) throw new Error('A staff scanner is required.');
  const permissionColumn = input.action === 'skip' ? 'may_skip' : 'may_reset';
  const target = input.action === 'skip' ? 'profile_check_exceptions' : 'profile_reset_invitations';
  const g = scanWriteGrant(ctx, actor, {
    purpose:
      input.action === 'skip'
        ? 'org_mode.scan.profile_desk_skip'
        : 'org_mode.scan.profile_desk_reset',
    now,
    target: row.passId,
    tables: ['profile_desk_cases', 'profile_desk_presentations', 'profile_desk_events', target],
    pass: { id: row.passId, facts: { pass: found.pass, credential: {} } },
    credentialRefs: found.credentialTombstoneRefs,
    checks: [
      currentReview(row),
      exactlyOne(
        'profile_desk_permissions',
        { staff_id: staff.id, may_open: 1, [permissionColumn]: 1, revision: permission.revision },
        undefined,
        'staff',
      ),
      tenantCheck(
        'stale',
        `EXISTS(SELECT 1 FROM profile_desk_cases dc WHERE dc.org_id={org} AND dc.mode={mode} AND dc.expires_at>?
        AND json_array(dc.id,dc.pass_id,dc.request_id,dc.scanner_id,dc.session_id,dc.staff_id,dc.actor_digest,dc.state,dc.revision,dc.action_id,dc.admission_operation_key)=?)`,
        [
          now,
          JSON.stringify([
            scope.id,
            row.passId,
            row.requestId,
            scanner.id,
            session.id,
            staff.id,
            input.actorDigest,
            'open',
            scope.revision,
            scope.actionId,
            scope.admissionOperationKey,
          ]),
        ],
      ),
      tenantCheck(
        'stale',
        `EXISTS(SELECT 1 FROM profile_desk_proofs p JOIN profile_desk_challenges c ON c.org_id={org} AND c.mode={mode} AND c.id=p.challenge_id
        JOIN profile_relationships r ON r.org_id={org} AND r.mode={mode} AND r.id=p.relationship_id AND r.ended_at IS NULL
        JOIN subject_links l ON l.org_id={org} AND l.mode={mode} AND l.id=r.subject_link_id AND l.ended_at IS NULL
        JOIN test_people person ON person.org_id={org} AND person.mode={mode} AND person.id=l.test_person_id AND person.status='active'
        JOIN users u ON u.id=person.user_id AND u.status='active'
        JOIN sessions s ON s.id_hash=p.session_id_hash AND s.user_id=u.id AND s.revoked_at IS NULL
        WHERE p.org_id={org} AND p.mode={mode} AND p.consumed_at IS NOT NULL AND p.expires_at>?
        AND json_array(p.id,p.pass_id,p.request_id,p.check_revision,p.policy_epoch,p.notice_digest,c.id,c.scanner_id,c.session_id,c.staff_id,c.actor_digest,c.permission_revision)=?
        AND p.profile_revision=person.profile_revision AND p.recovery_epoch=person.recovery_epoch AND p.access_revision=u.access_revision
        AND s.client='web' AND s.amr='oidc' AND s.scope_org_id IS NULL AND s.expires_at>? AND s.idle_expires_at>?
        AND s.auth_time BETWEEN ? AND ? AND EXISTS(SELECT 1 FROM auth_identities ai WHERE ai.user_id=u.id AND ai.provider='pocketid' AND ai.created_at<=s.created_at)
        AND c.cancelled_at IS NULL AND c.expires_at>?)`,
        [
          now,
          JSON.stringify([
            proof.id,
            row.passId,
            row.requestId,
            row.checkRevision,
            row.policyEpoch,
            input.noticeDigest,
            scope.challengeId,
            scanner.id,
            session.id,
            staff.id,
            input.actorDigest,
            permission.revision,
          ]),
          now,
          now,
          now - STEP_UP_SECONDS * 1000,
          now,
          now,
        ],
      ),
    ],
  });
  g.update('profile_desk_presentations', {
    where: {
      id: input.presentationId,
      pass_id: row.passId,
      case_id: scope.id,
      consumed_at: null,
      expires_at: gt(now),
    },
    set: { consumed_at: now },
    require: 'one',
  });
  g.update('profile_desk_cases', {
    where: { id: scope.id, pass_id: row.passId, state: 'open', revision: scope.revision },
    set: { state: 'resolved' },
    inc: ['revision'],
    require: 'one',
  });
  g.insertSelect(
    'profile_desk_events',
    [
      'id',
      'pass_id',
      'case_id',
      'scanner_id',
      'session_id',
      'staff_id',
      'actor_digest',
      'operation_key',
      'request_digest',
      'action',
      'case_revision',
      'created_at',
      'reason',
    ],
    [
      input.eventId,
      row.passId,
      scope.id,
      scanner.id,
      session.id,
      staff.id,
      input.actorDigest,
      input.key,
      input.requestDigest,
      input.action,
      scope.revision + 1,
      now,
      input.action === 'skip' ? 'checked_in_person' : 'reconsider',
    ],
  );
  const common = [
    'id',
    'pass_id',
    'request_id',
    'relationship_id',
    'relationship_generation',
    'case_id',
    'event_id',
    'scanner_id',
    'session_id',
    'staff_id',
    'action_id',
    'admission_operation_key',
    'policy_epoch',
  ];
  const values = [
    input.resultId,
    row.passId,
    row.requestId,
    row.relationshipId,
    row.relationshipGeneration,
    scope.id,
    input.eventId,
    scanner.id,
    session.id,
    staff.id,
    scope.actionId,
    scope.admissionOperationKey,
    row.policyEpoch,
  ];
  if (input.action === 'skip')
    g.insertSelect(
      target,
      [...common, 'request_revision', 'check_revision', 'created_at', 'expires_at'],
      [...values, row.requestRevision, row.checkRevision, now, input.expiresAt],
    );
  else
    g.insertSelect(
      target,
      [
        ...common,
        'request_revision',
        'check_revision',
        'notice_digest',
        'created_at',
        'expires_at',
        'state',
      ],
      [
        ...values,
        row.requestRevision,
        row.checkRevision,
        input.noticeDigest,
        now,
        input.expiresAt,
        'open',
      ],
    );
  g.add(
    grantedAudit(g, ctx, {
      orgId: actor.orgId,
      ...scanAuditActor(actor),
      action: `scan.profile_desk.${input.action}`,
      targetType: 'profile_desk_case',
      targetId: scope.id,
      detail: { staffId: staff.id },
    }),
  );
  await g.commit();
}
