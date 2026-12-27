import { grantedBatch } from '../../platform/authority-batch.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { tenantCheck, tenantSql } from '../../platform/authority-cond.ts';
import { gt } from '../../platform/authority-expr.ts';
import { writePart } from '../../platform/authority-include.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { ScanActor } from '../scan/actor.ts';
import { profileManagerChecks } from '../scan/profile-override-authority.ts';
import { currentReview, type Review } from '../scan/repo-profile-checks.ts';
import type { ProfileOverrideAuthority } from '../scan/repo-profile-override.ts';
import type { Found } from '../scan/resolve.ts';
import { scanAuditActor, scanWriteGrant } from '../scan/scan-write-grant.ts';
import type { DeskPermission } from './repo-desk-challenge.ts';
import type { OpenProof } from './repo-desk-open.ts';

import type { ResolveCase } from './repo-desk-resolve-read.ts';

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
    manager: ProfileOverrideAuthority | null;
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
    tables: [
      'profile_desk_cases',
      'profile_desk_presentations',
      'profile_desk_events',
      target,
      ...(input.manager ? ['profile_override_approvals', 'scan_overrides'] : []),
    ],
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
    ],
  });
  const proofGuard = scanWriteGrant(ctx, actor, {
    purpose:
      input.action === 'skip'
        ? 'org_mode.scan.profile_desk_skip'
        : 'org_mode.scan.profile_desk_reset',
    now,
    target: row.passId,
    checks: [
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
  const managerGuard = input.manager
    ? scanWriteGrant(ctx, actor, {
        purpose:
          input.action === 'skip'
            ? 'org_mode.scan.profile_desk_skip'
            : 'org_mode.scan.profile_desk_reset',
        now,
        target: row.passId,
        checks: [
          ...profileManagerChecks(actor, input.manager, now, scope.id),
          exactlyOne(
            'profile_desk_permissions',
            {
              staff_id: input.manager.managerId,
              may_open: 1,
              [permissionColumn]: 1,
              revision: input.manager.managerPermissionRevision,
            },
            undefined,
            'staff',
          ),
          tenantCheck(
            'staff',
            `EXISTS(SELECT 1 FROM profile_override_approvals v
          WHERE v.org_id={org} AND v.mode={mode} AND v.override_id=? AND v.case_id=? AND v.presentation_id=? AND v.state='opened'
            AND EXISTS(SELECT 1 FROM json_each(v.allowed_actions) WHERE value=?)
            AND EXISTS(SELECT 1 FROM json_each(v.manager_actions) WHERE value=?))`,
            [input.manager.overrideId, scope.id, input.presentationId, input.action, input.action],
          ),
        ],
      })
    : null;
  if (input.manager) {
    g.update('profile_override_approvals', {
      where: {
        override_id: input.manager.overrideId,
        pass_id: row.passId,
        state: 'opened',
        case_id: scope.id,
        presentation_id: input.presentationId,
      },
      set: { state: 'used', used_at: now },
      require: 'one',
    });
    g.include(
      writePart(
        `UPDATE scan_overrides SET state='used',used_at=? WHERE id=? AND org_id={org} AND mode={mode} AND state='granted' AND {grant} RETURNING id`,
        [now, input.manager.overrideId],
      ),
    );
    g.assert('stale', [
      tenantSql(
        "EXISTS(SELECT 1 FROM scan_overrides o WHERE o.org_id={org} AND o.mode={mode} AND o.id=? AND o.state='used' AND o.used_at=?)",
        [input.manager.overrideId, now],
      ),
    ]);
  }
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
      detail: {
        staffId: staff.id,
        ...(input.manager ? { managerStaffId: input.manager.managerId } : {}),
      },
    }),
  );
  await grantedBatch(ctx.env.DB, managerGuard ? [proofGuard, managerGuard, g] : [proofGuard, g]);
}
