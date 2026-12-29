import { grantedBatch } from '../../platform/authority-batch.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { KioskDeskOpen } from '../kiosk/profile-desk-types.ts';
import { kioskDeskOpenGuard } from '../kiosk/repo-profile-desk-open.ts';
import type { ScanActor } from '../scan/actor.ts';
import { consumePresentation } from '../scan/presentation-proof.ts';
import { currentReview, type Review } from '../scan/repo-profile-checks.ts';
import type { ProfileOverrideAuthority } from '../scan/repo-profile-override.ts';
import { profileManagerChecks } from '../scan/repo-profile-override-authority.ts';
import type { Found } from '../scan/resolve.ts';
import { scanAuditActor, scanWriteGrant } from '../scan/scan-write-grant.ts';
import type { DeskPermission } from './repo-desk-challenge.ts';

export interface OpenProof {
  id: string;
  passId: string;
  requestId: string;
  relationshipId: string;
  relationshipGeneration: number;
  policyEpoch: number;
  ownerGeneration: number;
  credentialGeneration: number;
  lifecycleGeneration: number;
  checkRevision: number;
  profileRevision: number;
  recoveryEpoch: number;
  accessRevision: number;
  actorUserId: string;
  sessionHash: string;
  noticeDigest: string;
  expiresAt: number;
  createdAt: number;
  actorDigest: string;
  actionId: string;
  admissionOperationKey: string;
  permissionRevision: number;
  consumedAt: number | null;
}
export function deskProofForDevice(db: D1Database, actor: ScanActor, challengeId: string) {
  return first<OpenProof>(
    db,
    `SELECT p.id,p.pass_id AS passId,p.request_id AS requestId,p.relationship_id AS relationshipId,
    p.relationship_generation AS relationshipGeneration,p.policy_epoch AS policyEpoch,p.owner_generation AS ownerGeneration,
    p.credential_generation AS credentialGeneration,p.lifecycle_generation AS lifecycleGeneration,p.check_revision AS checkRevision,
    p.profile_revision AS profileRevision,p.recovery_epoch AS recoveryEpoch,p.access_revision AS accessRevision,p.actor_user_id AS actorUserId,
    p.session_id_hash AS sessionHash,p.notice_digest AS noticeDigest,p.created_at AS createdAt,p.expires_at AS expiresAt,p.consumed_at AS consumedAt,c.actor_digest AS actorDigest,c.action_id AS actionId,c.admission_operation_key AS admissionOperationKey,c.permission_revision AS permissionRevision
    FROM profile_desk_proofs p JOIN profile_desk_challenges c ON c.id=p.challenge_id AND c.org_id=p.org_id AND c.mode=p.mode
    WHERE p.org_id=? AND p.mode=? AND c.id=? AND c.scanner_id=? AND c.session_id=? AND c.staff_id=? AND c.cancelled_at IS NULL`,
    [
      actor.orgId,
      actor.mode,
      challengeId,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
    ],
  );
}

export async function insertDeskCase(
  ctx: ServiceContext,
  actor: ScanActor,
  found: Found,
  row: Review,
  proof: OpenProof,
  permission: DeskPermission,
  input: {
    caseId: string;
    presentationId: string;
    challengeId: string;
    operationKey: string;
    actorDigest: string;
    expiresAt: number;
    manager: ProfileOverrideAuthority | null;
    kiosk?: KioskDeskOpen;
  },
) {
  const now = ctx.clock.now();
  const scanner = actor.scanner;
  const session = actor.scanningSession;
  const staff = actor.staff;
  if (!scanner || !session || !staff) throw new Error('A staff scanner is required.');
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_desk_open',
    now,
    target: row.passId,
    tables: [
      'profile_desk_proofs',
      'profile_desk_cases',
      'profile_desk_presentations',
      ...(input.manager ? ['profile_override_approvals', 'profile_desk_manager_cases'] : []),
      ...(input.kiosk ? ['scan_presentations', 'kiosk_profile_desk_cases'] : []),
    ],
    pass: { id: row.passId, facts: { pass: found.pass, credential: {} } },
    credentialRefs: found.credentialTombstoneRefs,
    checks: [
      currentReview(row),
      exactlyOne(
        'profile_desk_permissions',
        { staff_id: staff.id, may_open: 1, revision: permission.revision },
        undefined,
        'staff',
      ),
      tenantCheck(
        'stale',
        `EXISTS(SELECT 1 FROM profile_desk_proofs p
        JOIN profile_desk_challenges c ON c.org_id={org} AND c.mode={mode} AND c.id=p.challenge_id
        JOIN profile_relationships r ON r.org_id={org} AND r.mode={mode} AND r.id=p.relationship_id AND r.ended_at IS NULL
        JOIN subject_links l ON l.org_id={org} AND l.mode={mode} AND l.id=r.subject_link_id AND l.ended_at IS NULL
        JOIN test_people person ON person.org_id={org} AND person.mode={mode} AND person.id=l.test_person_id AND person.status='active'
        JOIN users u ON u.id=person.user_id AND u.status='active'
        JOIN sessions s ON s.id_hash=p.session_id_hash AND s.user_id=u.id AND s.revoked_at IS NULL
        WHERE p.org_id={org} AND p.mode={mode} AND p.consumed_at IS NULL AND c.cancelled_at IS NULL
          AND json_array(p.id,p.pass_id,p.request_id,c.id,c.scanner_id,c.session_id,c.staff_id,c.actor_digest)=?
          AND MIN(p.expires_at,s.expires_at,s.idle_expires_at,c.expires_at)>?
          AND p.profile_revision=person.profile_revision AND p.recovery_epoch=person.recovery_epoch AND p.access_revision=u.access_revision
          AND s.client='web' AND s.amr='oidc' AND s.scope_org_id IS NULL
          AND s.auth_time BETWEEN ? AND ? AND EXISTS(SELECT 1 FROM auth_identities ai WHERE ai.user_id=u.id AND ai.provider='pocketid' AND ai.created_at<=s.created_at))`,
        [
          JSON.stringify([
            proof.id,
            row.passId,
            row.requestId,
            input.challengeId,
            scanner.id,
            session.id,
            staff.id,
            input.actorDigest,
          ]),
          now,
          now - STEP_UP_SECONDS * 1000,
          now,
        ],
      ),
    ],
  });
  g.update('profile_desk_proofs', {
    where: {
      id: proof.id,
      pass_id: row.passId,
      challenge_id: input.challengeId,
      consumed_at: null,
    },
    set: { consumed_at: now },
    require: 'one',
  });
  g.insertSelect(
    'profile_desk_cases',
    [
      'id',
      'pass_id',
      'request_id',
      'relationship_id',
      'relationship_generation',
      'proof_id',
      'scanner_id',
      'session_id',
      'staff_id',
      'actor_digest',
      'action_id',
      'admission_operation_key',
      'operation_key',
      'state',
      'reason',
      'revision',
      'created_at',
      'expires_at',
    ],
    [
      input.caseId,
      row.passId,
      row.requestId,
      row.relationshipId,
      row.relationshipGeneration,
      proof.id,
      scanner.id,
      session.id,
      staff.id,
      input.actorDigest,
      proof.actionId,
      proof.admissionOperationKey,
      input.operationKey,
      'open',
      'required_refusal',
      1,
      now,
      input.expiresAt,
    ],
  );
  g.insertSelect(
    'profile_desk_presentations',
    [
      'id',
      'pass_id',
      'case_id',
      'proof_id',
      'scanner_id',
      'session_id',
      'staff_id',
      'actor_digest',
      'created_at',
      'expires_at',
    ],
    [
      input.presentationId,
      row.passId,
      input.caseId,
      proof.id,
      scanner.id,
      session.id,
      staff.id,
      input.actorDigest,
      now,
      input.expiresAt,
    ],
  );
  if (input.manager)
    g.update('profile_override_approvals', {
      where: { override_id: input.manager.overrideId, pass_id: row.passId, state: 'open' },
      set: {
        state: 'opened',
        case_id: input.caseId,
        presentation_id: input.presentationId,
        manager_permission_revision: input.manager.managerPermissionRevision,
        manager_actions: JSON.stringify([
          ...(input.manager.mayReset ? ['reset'] : []),
          ...(input.manager.maySkip ? ['skip'] : []),
          ...(input.manager.sourceKind === 'local' && input.manager.mayCard ? ['card'] : []),
        ]),
      },
      require: 'one',
    });
  if (input.manager)
    g.insertSelect(
      'profile_desk_manager_cases',
      ['case_id', 'pass_id', 'override_id'],
      [input.caseId, row.passId, input.manager.overrideId],
    );
  if (input.kiosk) {
    if (input.kiosk.presentation) consumePresentation(g, input.kiosk.presentation, now);
    g.insertSelect(
      'kiosk_profile_desk_cases',
      ['pass_id', 'case_id', 'challenge_id', 'presentation_id', 'basic_binding_id'],
      [
        row.passId,
        input.caseId,
        input.challengeId,
        input.kiosk.presentation?.id ?? null,
        input.kiosk.basic?.bindingId ?? null,
      ],
    );
  }
  g.add(
    grantedAudit(g, ctx, {
      orgId: actor.orgId,
      ...scanAuditActor(actor),
      action: 'scan.profile_desk.opened',
      targetType: 'profile_desk_case',
      targetId: input.caseId,
      detail: {
        staffId: staff.id,
        ...(input.manager ? { managerStaffId: input.manager.managerId } : {}),
      },
    }),
  );
  const authority = input.manager
    ? scanWriteGrant(ctx, actor, {
        purpose: 'org_mode.scan.profile_desk_open',
        now,
        target: row.passId,
        checks: profileManagerChecks(actor, input.manager, now),
      })
    : null;
  const kioskGuard = input.kiosk
    ? kioskDeskOpenGuard(ctx, actor, input.kiosk, input.challengeId, row.passId, now)
    : null;
  await grantedBatch(ctx.env.DB, [
    ...(authority ? [authority] : []),
    ...(kioskGuard ? [kioskGuard] : []),
    g,
  ]);
}

export async function existingDeskCase(
  db: D1Database,
  actor: ScanActor,
  proof: OpenProof,
  operationKey: string,
  actorDigest: string,
  now: number,
) {
  return first<{ caseId: string; presentationId: string; revision: number; expiresAt: number }>(
    db,
    `SELECT c.id AS caseId,p.id AS presentationId,c.revision,c.expires_at AS expiresAt
    FROM profile_desk_cases c JOIN profile_desk_presentations p ON p.org_id=c.org_id AND p.mode=c.mode AND p.pass_id=c.pass_id AND p.case_id=c.id
    JOIN profile_desk_proofs proof ON proof.id=c.proof_id AND proof.org_id=c.org_id AND proof.mode=c.mode AND proof.pass_id=c.pass_id
    JOIN profile_relationships r ON r.id=proof.relationship_id AND r.org_id=proof.org_id AND r.mode=proof.mode AND r.ended_at IS NULL
    JOIN subject_links l ON l.id=r.subject_link_id AND l.org_id=r.org_id AND l.mode=r.mode AND l.ended_at IS NULL
    JOIN test_people person ON person.id=l.test_person_id AND person.org_id=l.org_id AND person.mode=l.mode AND person.status='active'
    JOIN users u ON u.id=person.user_id AND u.status='active'
    JOIN sessions s ON s.id_hash=proof.session_id_hash AND s.user_id=u.id AND s.revoked_at IS NULL
    WHERE c.org_id=? AND c.mode=? AND c.proof_id=? AND c.scanner_id=? AND c.session_id=? AND c.staff_id=?
      AND c.operation_key=? AND c.actor_digest=? AND c.state='open' AND c.expires_at>? AND p.consumed_at IS NULL AND p.expires_at>?
      AND proof.profile_revision=person.profile_revision AND proof.recovery_epoch=person.recovery_epoch AND proof.access_revision=u.access_revision
      AND s.client='web' AND s.amr='oidc' AND s.scope_org_id IS NULL AND s.expires_at>? AND s.idle_expires_at>?
      AND s.auth_time BETWEEN ? AND ? AND EXISTS(SELECT 1 FROM auth_identities ai WHERE ai.user_id=u.id AND ai.provider='pocketid' AND ai.created_at<=s.created_at)`,
    [
      actor.orgId,
      actor.mode,
      proof.id,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
      operationKey,
      actorDigest,
      now,
      now,
      now,
      now,
      now - STEP_UP_SECONDS * 1000,
      now,
    ],
  );
}
