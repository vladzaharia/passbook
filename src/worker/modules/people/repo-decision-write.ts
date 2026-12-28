import type { ProfileSharingPolicy } from '../../../shared/contracts/profile-sharing.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { type Check, rawCheck, rowIs } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from './repo-access.ts';
import type { DecisionRequest } from './repo-decision-read.ts';

interface FamilyCheck {
  id: string;
  revision: number;
  suppressed: number;
  requiredLock: number;
}
export function familyCheck(db: D1Database, row: DecisionRequest, policy: ProfileSharingPolicy) {
  return first<FamilyCheck>(
    db,
    `SELECT id,revision,suppressed,required_lock AS requiredLock FROM profile_checks
    WHERE org_id=? AND mode=? AND subject_id=? AND family_id=? AND recipient_id=? AND action=?`,
    [row.orgId, row.mode, row.subjectId, policy.familyId, policy.recipientId, policy.action],
  );
}

export async function writeDecision(
  ctx: ServiceContext,
  session: SessionAuth,
  row: DecisionRequest,
  policy: ProfileSharingPolicy,
  input: {
    operation: 'accept' | 'decline' | 'withdraw';
    noticeDigest: string;
    bodyDigest: string;
    returnAttempt?: string;
    delegated?: { id: string; operation: 'accept' | 'decline' };
    keyHash: string;
    fields: { output: string; version: string; assurance: 'self' | 'endpoint' | 'verified' }[];
  },
  prior: FamilyCheck | null,
  checks: Check[],
) {
  const now = ctx.clock.now();
  const id = ctx.ids.id();
  const state =
    input.operation === 'accept'
      ? 'approved'
      : input.operation === 'decline'
        ? 'declined'
        : 'withdrawn';
  const sessionCheck = personalSessionGuard(session, now, true);
  const decisionFor =
    input.delegated && row.beneficiaryUserId
      ? { ...input.delegated, beneficiaryUserId: row.beneficiaryUserId }
      : undefined;
  if (input.delegated && !decisionFor)
    throw new Error('Missing beneficiary for delegated decision.');
  const g = grant(ctx, {
    purpose: 'org_mode.profile.decision',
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
        ...(decisionFor ? { decisionFor } : {}),
        requestId: row.id,
        familyId: policy.familyId,
        recipientId: policy.recipientId,
        action: policy.action,
        generation: row.relationshipGeneration,
        subjectId: row.subjectId,
        linkId: row.linkId,
        profileId: row.profileId,
      },
    },
    tables: ['profile_requests', 'profile_checks', 'profile_decisions', 'profile_grant_fields'],
    codes: { stale: 'PROFILE_DECISION_CONFLICT', lineage: 'PROFILE_DECISION_CONFLICT' },
    checks: [
      ...checks,
      ...(policy.purpose === 'visit_receipt' && row.state === 'approved'
        ? [
            tenantCheck(
              'stale',
              `NOT EXISTS(SELECT 1 FROM profile_deliveries delivery
                WHERE delivery.org_id={org} AND delivery.mode={mode} AND delivery.pass_id=?
                  AND delivery.request_id=? AND delivery.decision_revision=? AND delivery.status='captured')`,
              [row.passId, row.id, row.revision],
            ),
          ]
        : []),
      rawCheck('stale', sessionCheck.sql, sessionCheck.params),
      rowIs('profile_requests', row.id, {
        pass_id: row.passId,
        revision: row.revision,
        state: row.state,
      }),
      rowIs('pass_profile_policies', row.passPolicyId, {
        pass_id: row.passId,
        terms_json: row.termsJson,
      }),
      tenantCheck(
        'stale',
        'COALESCE((SELECT e.epoch FROM pass_profile_policy_epochs e WHERE e.org_id={org} AND e.mode={mode} AND e.pass_id=?),0)=?',
        [row.passId, row.policyEpoch],
      ),
      tenantCheck(
        'stale',
        'NOT EXISTS(SELECT 1 FROM profile_decisions d WHERE d.org_id={org} AND d.mode={mode} AND d.actor_user_id=? AND d.key_hash=?)',
        [session.userId, input.keyHash],
      ),
      tenantCheck(
        'stale',
        prior
          ? 'EXISTS(SELECT 1 FROM profile_checks c WHERE c.org_id={org} AND c.mode={mode} AND c.id=? AND c.subject_id=? AND c.revision=?)'
          : 'NOT EXISTS(SELECT 1 FROM profile_checks c WHERE c.org_id={org} AND c.mode={mode} AND c.subject_id=? AND c.family_id=? AND c.recipient_id=? AND c.action=?)',
        prior
          ? [prior.id, row.subjectId, prior.revision]
          : [row.subjectId, policy.familyId, policy.recipientId, policy.action],
      ),
    ],
  });
  g.update('profile_requests', {
    where: { id: row.id, pass_id: row.passId, revision: row.revision },
    set: { state },
    inc: ['revision'],
    require: 'one',
  });
  if (prior)
    g.update('profile_checks', {
      where: {
        id: prior.id,
        subject_id: row.subjectId,
        family_id: policy.familyId,
        recipient_id: policy.recipientId,
        action: policy.action,
        revision: prior.revision,
      },
      set: {
        suppressed:
          input.operation === 'decline' || (input.operation === 'withdraw' && row.required)
            ? 1
            : input.operation === 'accept'
              ? 0
              : prior.suppressed,
        required_lock: row.required && input.operation !== 'accept' ? 1 : prior.requiredLock,
        updated_at: now,
      },
      inc: ['revision'],
      require: 'one',
    });
  else
    g.insertSelect(
      'profile_checks',
      [
        'id',
        'subject_id',
        'family_id',
        'recipient_id',
        'action',
        'suppressed',
        'required_lock',
        'revision',
        'updated_at',
      ],
      [
        ctx.ids.id(),
        row.subjectId,
        policy.familyId,
        policy.recipientId,
        policy.action,
        input.operation === 'decline' || (input.operation === 'withdraw' && row.required) ? 1 : 0,
        row.required && input.operation !== 'accept' ? 1 : 0,
        1,
        now,
      ],
    );
  g.insertSelect(
    'profile_decisions',
    [
      'id',
      'pass_id',
      'request_id',
      'actor_user_id',
      'delegation_id',
      'beneficiary_user_id',
      'session_id_hash',
      'operation',
      'notice_digest',
      'body_digest',
      'return_attempt',
      'key_hash',
      'request_revision',
      'check_revision',
      'created_at',
    ],
    [
      id,
      row.passId,
      row.id,
      session.userId,
      decisionFor?.id ?? null,
      decisionFor?.beneficiaryUserId ?? null,
      session.sessionId,
      input.operation,
      input.noticeDigest,
      input.bodyDigest,
      input.returnAttempt ?? null,
      input.keyHash,
      row.revision + 1,
      (prior?.revision ?? 0) + 1,
      now,
    ],
  );
  for (const field of input.fields)
    g.insertSelect(
      'profile_grant_fields',
      ['id', 'pass_id', 'request_id', 'decision_id', 'output', 'field_version', 'assurance'],
      [ctx.ids.id(), row.passId, row.id, id, field.output, field.version, field.assurance],
    );
  await g.commit();
  return { decisionId: id, requestId: row.id, state, revision: row.revision + 1 };
}
