import type { ProfileSharingPolicy } from '../../../shared/contracts/profile-sharing.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { rawCheck, rowIs } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { gt } from '../../platform/authority-expr.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from './repo-access.ts';
import type { DecisionRequest } from './repo-decision-read.ts';
import { type KioskResetOrigin, kioskResetOriginCheck } from './repo-kiosk-reset-origin.ts';
import { type StopScope, stopScopeCheck } from './repo-profile-stop.ts';
import type { ResetInvitation } from './repo-reset-read.ts';

export async function writeResetApproval(
  ctx: ServiceContext,
  session: SessionAuth,
  row: DecisionRequest,
  policy: ProfileSharingPolicy,
  invite: ResetInvitation,
  input: {
    keyHash: string;
    bodyDigest: string;
    profileRevision: number;
    recoveryEpoch: number;
    accessRevision: number;
    fields: { output: string; version: string; assurance: 'self' | 'endpoint' | 'verified' }[];
  },
  checks: Check[],
  origin?: KioskResetOrigin,
  stop?: StopScope,
) {
  const now = ctx.clock.now();
  const guard = personalSessionGuard(session, now, true);
  const approvalId = ctx.ids.id();
  const g = grant(ctx, {
    purpose: 'org_mode.profile.reset_decision',
    target: row.passId,
    principal: {
      kind: 'profile',
      userId: session.userId,
      sessionIdHash: session.sessionId,
      orgId: row.orgId,
      mode: row.mode,
      passId: row.passId,
      ownerGeneration: row.ownerGeneration,
      existingRelationship: {
        id: row.relationshipId,
        requestId: row.id,
        resetInvitationId: invite.id,
        familyId: policy.familyId,
        recipientId: policy.recipientId,
        action: policy.action,
        generation: row.relationshipGeneration,
        subjectId: row.subjectId,
        linkId: row.linkId,
        profileId: row.profileId,
      },
    },
    tables: ['profile_reset_invitations', 'profile_reset_approvals', 'profile_reset_fields'],
    codes: { stale: 'PROFILE_DECISION_CONFLICT', lineage: 'PROFILE_DECISION_CONFLICT' },
    checks: [
      rawCheck('actor', guard.sql, guard.params),
      ...checks,
      ...(origin ? [kioskResetOriginCheck(origin, now)] : []),
      ...(stop ? [stopScopeCheck(stop, now)] : []),
      rowIs('profile_requests', row.id, {
        pass_id: row.passId,
        revision: invite.requestRevision,
        state: row.state,
      }),
      tenantCheck(
        'stale',
        `EXISTS(SELECT 1 FROM profile_reset_invitations i JOIN profile_desk_cases c ON c.org_id={org} AND c.mode={mode} AND c.pass_id=i.pass_id AND c.id=i.case_id AND c.state='resolved'
        JOIN profile_desk_proofs p ON p.org_id={org} AND p.mode={mode} AND p.pass_id=c.pass_id AND p.id=c.proof_id
        JOIN profile_desk_challenges h ON h.org_id={org} AND h.mode={mode} AND h.id=p.challenge_id AND h.cancelled_at IS NULL
        JOIN profile_desk_permissions permission ON permission.org_id={org} AND permission.mode={mode} AND permission.staff_id=i.staff_id AND permission.may_open=1 AND permission.may_reset=1 AND permission.revision=h.permission_revision
        JOIN scanners scanner ON scanner.org_id={org} AND scanner.mode={mode} AND scanner.id=i.scanner_id AND scanner.revoked_at IS NULL ${origin ? '' : 'AND scanner.staff_id=i.staff_id'}
        JOIN scanning_devices device ON device.scanner_id=scanner.id AND device.session_id=i.session_id
        JOIN scanning_sessions scan_session ON scan_session.org_id={org} AND scan_session.mode={mode} AND scan_session.id=i.session_id AND scan_session.status='active'
        LEFT JOIN profile_checks checkrow ON checkrow.org_id={org} AND checkrow.mode={mode} AND checkrow.subject_id=? AND checkrow.family_id=? AND checkrow.recipient_id=? AND checkrow.action=?
        JOIN pass_profile_policy_epochs epoch ON epoch.org_id={org} AND epoch.mode={mode} AND epoch.pass_id=i.pass_id
        WHERE i.org_id={org} AND i.mode={mode} AND i.id=? AND i.pass_id=? AND i.request_id=? AND i.state='open' AND i.expires_at>?
          AND i.request_revision=? AND i.check_revision=COALESCE(checkrow.revision,0) AND COALESCE(checkrow.suppressed,0)=${stop ? 0 : 1} AND i.policy_epoch=epoch.epoch AND i.notice_digest=?)`,
        [
          row.subjectId,
          policy.familyId,
          policy.recipientId,
          policy.action,
          invite.id,
          row.passId,
          row.id,
          now,
          row.revision,
          invite.noticeDigest,
        ],
      ),
      tenantCheck(
        'stale',
        `NOT EXISTS(SELECT 1 FROM profile_reset_approvals approval WHERE approval.org_id={org} AND approval.mode={mode} AND approval.actor_user_id=? AND approval.key_hash=?)`,
        [session.userId, input.keyHash],
      ),
    ],
  });
  g.update('profile_reset_invitations', {
    where: {
      id: invite.id,
      pass_id: row.passId,
      request_id: row.id,
      state: 'open',
      expires_at: gt(now),
    },
    set: { state: 'approved' },
    require: 'one',
  });
  g.insertSelect(
    'profile_reset_approvals',
    [
      'id',
      'pass_id',
      'request_id',
      'invitation_id',
      'actor_user_id',
      'session_id_hash',
      'profile_revision',
      'recovery_epoch',
      'access_revision',
      'key_hash',
      'body_digest',
      'created_at',
    ],
    [
      approvalId,
      row.passId,
      row.id,
      invite.id,
      session.userId,
      session.sessionId,
      input.profileRevision,
      input.recoveryEpoch,
      input.accessRevision,
      input.keyHash,
      input.bodyDigest,
      now,
    ],
  );
  for (const field of input.fields)
    g.insertSelect(
      'profile_reset_fields',
      [
        'id',
        'pass_id',
        'request_id',
        'invitation_id',
        'approval_id',
        'output',
        'field_version',
        'assurance',
      ],
      [
        ctx.ids.id(),
        row.passId,
        row.id,
        invite.id,
        approvalId,
        field.output,
        field.version,
        field.assurance,
      ],
    );
  g.audit({
    at: now,
    orgId: row.orgId,
    actorType: 'user',
    actorId: session.userId,
    action: 'profile.reset_approved',
    targetType: 'profile_request',
    targetId: row.id,
    requestId: ctx.requestId,
    ipPrefix: null,
    detail: null,
  });
  await g.commit();
  return { approvalId, expiresAt: invite.expiresAt };
}
