import type { Mode } from '../../../shared/contracts/common.ts';
import type { DelegationAction } from '../../../shared/contracts/person-delegations.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { rawCheck, rowIs } from '../../platform/authority-checks.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from './repo-access.ts';

interface Scope {
  orgId: string;
  mode: Mode;
  passId: string;
  ownerGeneration: number;
  relationshipId: string;
  relationshipGeneration: number;
  requestId: string;
  purpose: string;
  audience: string;
  outputs: string;
}

export interface Delegation extends Scope {
  id: string;
  action: DelegationAction;
  revision: number;
  expiresAt: number;
}

const current = `FROM profile_requests req
  JOIN pass_profile_policies pin ON pin.id = req.pass_policy_id
  JOIN profile_relationships rel ON rel.id = req.relationship_id AND rel.relationship_generation = req.relationship_generation
  JOIN passes p ON p.org_id = rel.org_id AND p.mode = rel.mode AND p.id = rel.pass_id
  JOIN subject_links sl ON sl.id = rel.subject_link_id AND sl.ended_at IS NULL
  JOIN credential_subjects subject ON subject.id = sl.subject_id AND subject.status = 'active'
  LEFT JOIN people live ON sl.mode = 'live' AND live.id = sl.person_id AND live.status = 'active'
  LEFT JOIN test_people test ON sl.mode = 'test' AND test.id = sl.test_person_id AND test.status = 'active'
  JOIN users u ON u.id = COALESCE(live.user_id, test.user_id) AND u.status = 'active'
  JOIN orgs org ON org.id = p.org_id AND org.status = 'active'`;
const active = `rel.ended_at IS NULL AND rel.owner_generation = p.owner_generation
  AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined = 0
  AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending')`;
const projection = `p.org_id AS orgId, p.mode, p.id AS passId, p.owner_generation AS ownerGeneration,
  rel.id AS relationshipId, rel.relationship_generation AS relationshipGeneration, req.id AS requestId,
  json_extract(pin.terms_json, '$.purpose') AS purpose, json_extract(pin.terms_json, '$.recipientId') AS audience,
  json_extract(pin.terms_json, '$.outputs') AS outputs`;

export function beneficiaryScope(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  requestId: string,
) {
  const guard = personalSessionGuard(session, ctx.clock.now(), true);
  return first<Scope>(
    ctx.env.DB,
    `SELECT ${projection} ${current}
    WHERE p.mode='test' AND p.id = ? AND req.id = ? AND u.id = ? AND ${active} AND ${guard.sql}`,
    [passId, requestId, session.userId, ...guard.params],
  );
}

export async function activeDelegations(
  ctx: ServiceContext,
  session: SessionAuth,
  requestId: string,
) {
  const now = ctx.clock.now();
  const guard = personalSessionGuard(session, now, false);
  const rows = await all<
    Pick<Delegation, 'id' | 'action' | 'revision' | 'requestId' | 'expiresAt'> & {
      accepted: number;
    }
  >(
    ctx.env.DB,
    `SELECT d.id,d.action,d.revision,d.request_id AS requestId,d.expires_at AS expiresAt,
      d.accepted_at IS NOT NULL AS accepted ${current}
    JOIN person_delegations d ON d.request_id=req.id AND d.relationship_id=rel.id
      AND d.relationship_generation=rel.relationship_generation AND d.pass_id=p.id
      AND d.org_id=p.org_id AND d.mode=p.mode
    WHERE p.mode='test' AND req.id=? AND u.id=? AND d.revoked_at IS NULL AND d.expires_at>?
      AND ${active} AND ${guard.sql}
    ORDER BY d.created_at DESC,d.id`,
    [requestId, session.userId, now, ...guard.params],
  );
  return rows.map((row) => ({ ...row, accepted: !!row.accepted }));
}

export function delegationOf(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  proof: { invitation: string } | { id: string; beneficiary: boolean },
) {
  const guard = personalSessionGuard(session, ctx.clock.now(), true);
  const claim = 'invitation' in proof;
  const identity = claim
    ? `d.invitation_hash = ? AND d.delegate_user_id IS NULL AND u.id <> ?
      AND NOT EXISTS (SELECT 1 FROM people blocked WHERE blocked.user_id=? AND blocked.status<>'active')`
    : proof.beneficiary
      ? 'd.id = ? AND u.id = ?'
      : 'd.id = ? AND d.delegate_user_id = ?';
  return first<Delegation>(
    ctx.env.DB,
    `SELECT ${projection}, d.id, d.action, d.revision, d.expires_at AS expiresAt
    ${current} JOIN person_delegations d ON d.request_id = req.id AND d.relationship_id = rel.id
    WHERE p.mode='test' AND p.id = ? AND ${identity} AND d.revoked_at IS NULL AND d.expires_at > ?
      AND ${active} AND ${guard.sql}`,
    [
      passId,
      claim ? proof.invitation : proof.id,
      session.userId,
      ...(claim ? [session.userId] : []),
      ctx.clock.now(),
      ...guard.params,
    ],
  );
}

/** C4 can use the same exact-scope predicate on reads and as a condition inside the consuming grant. */
export function delegationGuard(
  session: SessionAuth,
  d: Delegation,
  action: DelegationAction,
  now: number,
  write: boolean,
) {
  const guard = personalSessionGuard(session, now, write);
  return {
    sql: `EXISTS (SELECT 1 ${current} JOIN person_delegations d ON d.request_id = req.id AND d.relationship_id = rel.id
      WHERE d.id = ? AND d.revision = ? AND d.delegate_user_id = ? AND d.action = ?
        AND d.relationship_generation = ? AND d.pass_id = ? AND d.request_id = ?
        AND d.audience_ref = ? AND d.purpose = ? AND d.outputs_json = ?
        AND d.revoked_at IS NULL AND d.expires_at > ? AND ${active} AND ${guard.sql})`,
    params: [
      d.id,
      d.revision,
      session.userId,
      action,
      d.relationshipGeneration,
      d.passId,
      d.requestId,
      d.audience,
      d.purpose,
      d.outputs,
      now,
      ...guard.params,
    ],
  };
}

function delegationGrant(
  ctx: ServiceContext,
  session: SessionAuth,
  d: Delegation,
  purpose:
    | 'org_mode.profile.delegate'
    | 'org_mode.profile.accept_delegation'
    | 'org_mode.profile.revoke_delegation',
  tokenHash?: string,
) {
  const guard = personalSessionGuard(session, ctx.clock.now(), true);
  return grant(ctx, {
    purpose,
    target: d.passId,
    tables: ['person_delegations'],
    principal: {
      kind: 'profile',
      orgId: d.orgId,
      mode: d.mode,
      userId: session.userId,
      sessionIdHash: session.sessionId,
      passId: d.passId,
      ownerGeneration: d.ownerGeneration,
      delegation: { id: d.id, relationshipId: d.relationshipId, requestId: d.requestId, tokenHash },
    },
    checks: [
      rawCheck('actor', guard.sql, guard.params),
      ...(tokenHash
        ? [
            rawCheck(
              'actor',
              "NOT EXISTS(SELECT 1 FROM people WHERE user_id=? AND status<>'active')",
              [session.userId],
            ),
          ]
        : []),
      rowIs('profile_relationships', d.relationshipId, {
        pass_id: d.passId,
        owner_generation: d.ownerGeneration,
        relationship_generation: d.relationshipGeneration,
        ended_at: null,
      }),
    ],
  });
}

export async function createDelegation(
  ctx: ServiceContext,
  session: SessionAuth,
  d: Delegation,
  tokenHash: string,
) {
  const g = delegationGrant(ctx, session, d, 'org_mode.profile.delegate');
  g.insertSelect(
    'person_delegations',
    [
      'id',
      'pass_id',
      'relationship_id',
      'relationship_generation',
      'request_id',
      'action',
      'purpose',
      'audience_ref',
      'outputs_json',
      'invitation_hash',
      'created_at',
      'expires_at',
    ],
    [
      d.id,
      d.passId,
      d.relationshipId,
      d.relationshipGeneration,
      d.requestId,
      d.action,
      d.purpose,
      d.audience,
      d.outputs,
      tokenHash,
      ctx.clock.now(),
      d.expiresAt,
    ],
  );
  await g.commit();
}

export async function changeDelegation(
  ctx: ServiceContext,
  session: SessionAuth,
  d: Delegation,
  tokenHash?: string,
) {
  const g = delegationGrant(
    ctx,
    session,
    d,
    tokenHash ? 'org_mode.profile.accept_delegation' : 'org_mode.profile.revoke_delegation',
    tokenHash,
  );
  g.update('person_delegations', {
    where: {
      id: d.id,
      pass_id: d.passId,
      relationship_id: d.relationshipId,
      request_id: d.requestId,
      revision: d.revision,
      revoked_at: null,
    },
    set: tokenHash
      ? { delegate_user_id: session.userId, accepted_at: ctx.clock.now() }
      : { revoked_at: ctx.clock.now() },
    inc: ['revision'],
    require: 'one',
    returning: ['id'],
  });
  await g.commit();
}
