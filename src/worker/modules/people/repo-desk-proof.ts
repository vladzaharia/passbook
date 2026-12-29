import type { ProfileSharingPolicy } from '../../../shared/contracts/profile-sharing.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { rawCheck, rowIs } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from './repo-access.ts';
import type { DecisionRequest } from './repo-decision-read.ts';
import { outputChecks, outputSubject } from './repo-outputs.ts';
import { type StopScope, stopScopeCheck } from './repo-profile-stop.ts';

export interface DeskChallengePrivate {
  id: string;
  passId: string;
  orgId: string;
  mode: 'test';
  expiresAt: number;
  tokenHash: string;
  device: string;
  site: string;
}
export function challengeByHash(db: D1Database, hash: string, now: number) {
  return first<DeskChallengePrivate>(
    db,
    `SELECT c.id,c.pass_id AS passId,c.org_id AS orgId,c.mode,c.expires_at AS expiresAt,c.token_hash AS tokenHash,s.name AS device,ss.name AS site
    FROM profile_desk_challenges c JOIN scanners s ON s.id=c.scanner_id AND s.org_id=c.org_id AND s.mode=c.mode AND s.revoked_at IS NULL AND s.staff_id=c.staff_id
    JOIN scanning_sessions ss ON ss.id=c.session_id AND ss.org_id=c.org_id AND ss.mode=c.mode AND ss.status='active'
    JOIN profile_desk_permissions p ON p.org_id=c.org_id AND p.mode=c.mode AND p.staff_id=c.staff_id AND p.may_open=1 AND p.revision=c.permission_revision
    WHERE c.token_hash=? AND c.mode='test' AND c.cancelled_at IS NULL AND c.expires_at>?`,
    [hash, now],
  );
}
export function priorDeskProof(db: D1Database, challenge: DeskChallengePrivate) {
  return first<{
    id: string;
    requestId: string;
    actorUserId: string;
    sessionHash: string;
    requestRevision: number;
    noticeDigest: string;
    expiresAt: number;
    consumedAt: number | null;
  }>(
    db,
    `SELECT id,request_id AS requestId,actor_user_id AS actorUserId,session_id_hash AS sessionHash,
      request_revision AS requestRevision,notice_digest AS noticeDigest,expires_at AS expiresAt,consumed_at AS consumedAt
    FROM profile_desk_proofs WHERE org_id=? AND mode=? AND challenge_id=?`,
    [challenge.orgId, challenge.mode, challenge.id],
  );
}
export async function insertDeskProof(
  ctx: ServiceContext,
  session: SessionAuth,
  row: DecisionRequest,
  policy: ProfileSharingPolicy,
  challenge: DeskChallengePrivate,
  checkRevision: number,
  noticeDigest: string,
  stop?: StopScope,
) {
  const now = ctx.clock.now();
  const scope = {
    orgId: row.orgId,
    mode: row.mode,
    passId: row.passId,
    relationshipId: row.relationshipId,
    relationshipGeneration: row.relationshipGeneration,
    ownerGeneration: row.ownerGeneration,
  };
  const subject = await outputSubject(ctx.env.DB, scope);
  if (!subject || subject.userId !== session.userId || subject.id !== row.profileId) return false;
  const guard = personalSessionGuard(session, now, true);
  const pass = await first<{ credentialGeneration: number; lifecycleGeneration: number }>(
    ctx.env.DB,
    `SELECT credential_generation AS credentialGeneration,lifecycle_generation AS lifecycleGeneration FROM passes WHERE id=?`,
    [row.passId],
  );
  if (!pass) return false;
  const g = grant(ctx, {
    purpose: 'org_mode.profile.desk_handoff',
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
        deskChallengeId: challenge.id,
        familyId: policy.familyId,
        recipientId: policy.recipientId,
        action: policy.action,
        generation: row.relationshipGeneration,
        subjectId: row.subjectId,
        linkId: row.linkId,
        profileId: row.profileId,
      },
    },
    tables: ['profile_desk_proofs'],
    codes: { stale: 'PROFILE_DESK_CHANGED', lineage: 'PROFILE_DESK_CHANGED' },
    checks: [
      rawCheck('actor', guard.sql, guard.params),
      ...outputChecks(scope, subject),
      rowIs('passes', row.passId, {
        credential_generation: pass.credentialGeneration,
        lifecycle_generation: pass.lifecycleGeneration,
      }),
      rowIs('profile_requests', row.id, {
        pass_id: row.passId,
        revision: row.revision,
        state: row.state,
      }),
      rowIs('pass_profile_policies', row.passPolicyId, {
        pass_id: row.passId,
        required: 1,
        terms_json: row.termsJson,
      }),
      tenantCheck(
        'stale',
        `EXISTS(SELECT 1 FROM profile_desk_challenges c JOIN scanners s ON s.id=c.scanner_id AND s.org_id={org} AND s.mode={mode}
        JOIN scanning_sessions ss ON ss.id=c.session_id AND ss.org_id={org} AND ss.mode={mode}
        JOIN profile_desk_permissions permission ON permission.org_id={org} AND permission.mode={mode} AND permission.staff_id=c.staff_id
        WHERE c.org_id={org} AND c.mode={mode} AND c.id=? AND c.pass_id=? AND c.token_hash=? AND c.cancelled_at IS NULL AND c.expires_at>?
          AND s.revoked_at IS NULL AND s.staff_id=c.staff_id AND ss.status='active' AND permission.may_open=1 AND permission.revision=c.permission_revision)`,
        [challenge.id, row.passId, challenge.tokenHash, now],
      ),
      ...(stop
        ? [
            stopScopeCheck(stop, now),
            tenantCheck(
              'stale',
              `COALESCE((SELECT c.revision FROM profile_checks c WHERE c.org_id={org} AND c.mode={mode} AND c.subject_id=? AND c.family_id=? AND c.recipient_id=? AND c.action=? AND c.suppressed=0),0)=?`,
              [row.subjectId, policy.familyId, policy.recipientId, policy.action, checkRevision],
            ),
            tenantCheck(
              'stale',
              `NOT EXISTS(SELECT 1 FROM profile_checks c WHERE c.org_id={org} AND c.mode={mode} AND c.subject_id=? AND c.family_id=? AND c.recipient_id=? AND c.action=? AND c.suppressed=1)`,
              [row.subjectId, policy.familyId, policy.recipientId, policy.action],
            ),
          ]
        : [
            tenantCheck(
              'stale',
              `EXISTS(SELECT 1 FROM profile_checks c WHERE c.org_id={org} AND c.mode={mode} AND c.subject_id=? AND c.family_id=? AND c.recipient_id=? AND c.action=? AND c.suppressed=1 AND c.revision=?)`,
              [row.subjectId, policy.familyId, policy.recipientId, policy.action, checkRevision],
            ),
          ]),
      tenantCheck(
        'stale',
        `COALESCE((SELECT e.epoch FROM pass_profile_policy_epochs e WHERE e.org_id={org} AND e.mode={mode} AND e.pass_id=?),0)=?`,
        [row.passId, row.policyEpoch],
      ),
      tenantCheck(
        'stale',
        `NOT EXISTS(SELECT 1 FROM profile_desk_proofs p WHERE p.org_id={org} AND p.mode={mode} AND p.challenge_id=?)`,
        [challenge.id],
      ),
    ],
  });
  g.insertSelect(
    'profile_desk_proofs',
    [
      'id',
      'pass_id',
      'request_id',
      'relationship_id',
      'relationship_generation',
      'challenge_id',
      'actor_user_id',
      'session_id_hash',
      'request_revision',
      'check_revision',
      'profile_revision',
      'recovery_epoch',
      'access_revision',
      'notice_digest',
      'policy_epoch',
      'owner_generation',
      'credential_generation',
      'lifecycle_generation',
      'created_at',
      'expires_at',
    ],
    [
      ctx.ids.id(),
      row.passId,
      row.id,
      row.relationshipId,
      row.relationshipGeneration,
      challenge.id,
      session.userId,
      session.sessionId,
      row.revision,
      checkRevision,
      subject.profileRevision,
      subject.recoveryEpoch,
      subject.accessRevision,
      noticeDigest,
      row.policyEpoch,
      row.ownerGeneration,
      pass.credentialGeneration,
      pass.lifecycleGeneration,
      now,
      challenge.expiresAt,
    ],
  );
  await g.commit();
  return true;
}
