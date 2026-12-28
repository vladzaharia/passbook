import type { Mode } from '../../../shared/contracts/common.ts';
import type { SeatPreview } from '../../../shared/contracts/pass-beneficiaries.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { type Check, rawCheck, rowIs } from '../../platform/authority-checks.ts';
import { exists, not } from '../../platform/authority-cond.ts';
import type { ProfilePrincipal } from '../../platform/authority-profile.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { PrepareRelationship, RelationshipInput } from './relationship-types.ts';
import { type ProfileAccess, personalSessionGuard, profileGuard } from './repo-access.ts';

export interface ClaimTarget {
  orgId: string;
  mode: Mode;
  passId: string;
  ownerGeneration: number;
  invitation?: NonNullable<ProfilePrincipal['invitation']>;
}

export async function beneficiaryTarget(
  ctx: ServiceContext,
  session: SessionAuth,
  passId: string,
  tokenHash?: string,
): Promise<ClaimTarget | null> {
  const guard = personalSessionGuard(session, ctx.clock.now(), true);
  const found = await first<ClaimTarget & { inviteId: string | null; slot: string | null }>(
    ctx.env.DB,
    `SELECT p.org_id AS orgId, p.mode, p.id AS passId, p.owner_generation AS ownerGeneration,
       i.id AS inviteId, i.beneficiary_slot AS slot
     FROM passes p LEFT JOIN beneficiary_invites i ON i.pass_id = p.id AND i.org_id = p.org_id
       AND i.mode = p.mode AND i.owner_generation = p.owner_generation AND i.issuer_user_id = p.owner_user_id
       AND i.token_hash = ? AND i.used_at IS NULL AND i.expires_at > ?
     WHERE p.id = ? AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
       AND p.test_data_quarantined = 0 AND ${tokenHash === undefined ? 'p.owner_user_id = ?' : 'i.id IS NOT NULL'}
       AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending')
       AND ${guard.sql}`,
    [
      tokenHash ?? null,
      ctx.clock.now(),
      passId,
      ...(tokenHash === undefined ? [session.userId] : []),
      ...guard.params,
    ],
  );
  if (!found) return null;
  const { orgId, mode, ownerGeneration, inviteId, slot } = found;
  return {
    orgId,
    mode,
    passId,
    ownerGeneration,
    ...(tokenHash && inviteId && slot ? { invitation: { id: inviteId, tokenHash, slot } } : {}),
  };
}

export async function invitationTarget(
  ctx: ServiceContext,
  session: SessionAuth,
  tokenHash: string,
) {
  const guard = personalSessionGuard(session, ctx.clock.now(), true);
  return first<SeatPreview>(
    ctx.env.DB,
    `SELECT p.id AS passId,p.mode,p.owner_generation AS ownerGeneration,i.beneficiary_slot AS beneficiarySlot
    FROM beneficiary_invites i JOIN passes p ON p.id=i.pass_id AND p.org_id=i.org_id AND p.mode=i.mode
    JOIN orgs org ON org.id=p.org_id AND org.status='active'
    WHERE i.token_hash=? AND i.used_at IS NULL AND i.expires_at>? AND p.mode='test'
      AND p.owner_user_id=i.issuer_user_id AND p.owner_generation=i.owner_generation
      AND p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined=0
      AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id=p.id AND t.state='pending')
      AND ${guard.sql}`,
    [tokenHash, ctx.clock.now(), ...guard.params],
  );
}

export function testProfile(db: D1Database, target: ClaimTarget, userId: string) {
  return first<ProfileAccess>(
    db,
    `SELECT t.id, t.user_id AS userId, t.profile_revision AS revision,
      t.recovery_epoch AS recoveryEpoch, u.access_revision AS accessRevision
    FROM test_people t JOIN users u ON u.id = t.user_id
    WHERE t.org_id = ? AND t.mode = 'test' AND t.user_id = ? AND t.status = 'active' AND u.status = 'active'`,
    [target.orgId, userId],
  );
}

export function openSubject(db: D1Database, target: ClaimTarget, profile: ProfileAccess) {
  const key = target.mode === 'live' ? 'person_id' : 'test_person_id';
  return first<{ subjectId: string; linkId: string }>(
    db,
    `SELECT s.id AS subjectId, l.id AS linkId FROM subject_links l
       JOIN credential_subjects s ON s.org_id = l.org_id AND s.mode = l.mode AND s.id = l.subject_id
     WHERE l.org_id = ? AND l.mode = ? AND l.${key} = ? AND l.ended_at IS NULL AND s.status = 'active'`,
    [target.orgId, target.mode, profile.id],
  );
}

export async function nextGeneration(db: D1Database, target: ClaimTarget, slot: string) {
  const row = await first<{ generation: number; active: number }>(
    db,
    `SELECT COALESCE(MAX(relationship_generation), 0) + 1 AS generation,
        COUNT(CASE WHEN ended_at IS NULL THEN 1 END) AS active
     FROM profile_relationships WHERE org_id = ? AND mode = ? AND pass_id = ? AND beneficiary_slot = ?`,
    [target.orgId, target.mode, target.passId, slot],
  );
  return row && !row.active ? row.generation : null;
}

const principal = (target: ClaimTarget, session: SessionAuth): ProfilePrincipal => ({
  kind: 'profile',
  ...target,
  userId: session.userId,
  sessionIdHash: session.sessionId,
});

function profileChecks(
  target: ClaimTarget,
  session: SessionAuth,
  now: number,
  profile: ProfileAccess,
): Check[] {
  const guard =
    target.mode === 'live'
      ? profileGuard(session, profile, now, true)
      : personalSessionGuard(session, now, true);
  const checks = [rawCheck('actor', guard.sql, guard.params)];
  if (target.mode === 'test')
    checks.push(
      rowIs('test_people', profile.id, {
        user_id: session.userId,
        status: 'active',
        profile_revision: profile.revision,
        recovery_epoch: profile.recoveryEpoch,
      }),
      rawCheck('actor', 'EXISTS (SELECT 1 FROM users WHERE id = ? AND access_revision = ?)', [
        session.userId,
        profile.accessRevision,
      ]),
    );
  return checks;
}

export async function enrollTest(ctx: ServiceContext, session: SessionAuth, target: ClaimTarget) {
  const now = ctx.clock.now();
  const guard = personalSessionGuard(session, now, true);
  const g = grant(ctx, {
    principal: principal(target, session),
    purpose: 'org_mode.profile.enroll',
    target: target.passId,
    tables: ['test_people'],
    checks: [
      rawCheck('actor', guard.sql, guard.params),
      rawCheck('actor', "NOT EXISTS(SELECT 1 FROM people WHERE user_id=? AND status<>'active')", [
        session.userId,
      ]),
    ],
  });
  g.insertSelect(
    'test_people',
    ['id', 'user_id', 'opted_in_at'],
    [ctx.ids.id(), session.userId, now],
    { when: [not(exists('test_people', { user_id: session.userId }))], returning: ['id'] },
  );
  await g.commit();
  return testProfile(ctx.env.DB, target, session.userId);
}

export async function issueInvitation(
  ctx: ServiceContext,
  session: SessionAuth,
  target: ClaimTarget,
  profile: ProfileAccess,
  slot: string,
  tokenHash: string,
  expiresAt: number,
) {
  const now = ctx.clock.now();
  const g = grant(ctx, {
    principal: principal(target, session),
    purpose: 'org_mode.profile.invite',
    target: target.passId,
    tables: ['beneficiary_invites'],
    checks: profileChecks(target, session, now, profile),
  });
  g.insertSelect(
    'beneficiary_invites',
    [
      'id',
      'pass_id',
      'issuer_user_id',
      'beneficiary_slot',
      'owner_generation',
      'token_hash',
      'created_at',
      'expires_at',
    ],
    [
      ctx.ids.id(),
      target.passId,
      session.userId,
      slot,
      target.ownerGeneration,
      tokenHash,
      now,
      expiresAt,
    ],
  );
  await g.commit();
}

export async function commitRelationship(
  ctx: ServiceContext,
  session: SessionAuth,
  target: ClaimTarget,
  profile: ProfileAccess,
  row: RelationshipInput,
  newSubject: boolean,
  prepare: Awaited<ReturnType<PrepareRelationship>>,
) {
  const identity = {
    profileId: profile.id,
    subjectId: row.subjectId,
    linkId: row.subjectLinkId,
    relationshipId: row.relationshipId,
  };
  const checks = [...profileChecks(target, session, ctx.clock.now(), profile), ...prepare.checks];
  if (!newSubject)
    checks.push(
      rowIs('credential_subjects', row.subjectId, { status: 'active' }),
      rowIs('subject_links', row.subjectLinkId, {
        subject_id: row.subjectId,
        ended_at: null,
        [target.mode === 'live' ? 'person_id' : 'test_person_id']: profile.id,
      }),
    );
  const g = grant(ctx, {
    principal: { ...principal(target, session), identity },
    purpose: 'org_mode.profile.claim',
    target: target.passId,
    checks,
    tables: [
      'credential_subjects',
      'subject_links',
      'profile_relationships',
      'beneficiary_invites',
      'profile_requests',
    ],
  });
  if (newSubject) {
    g.insertSelect('credential_subjects', ['id'], [row.subjectId]);
    g.insertSelect(
      'subject_links',
      ['id', 'subject_id', target.mode === 'live' ? 'person_id' : 'test_person_id', 'started_at'],
      [row.subjectLinkId, row.subjectId, profile.id, row.now],
    );
  }
  if (target.invitation)
    g.update('beneficiary_invites', {
      where: { id: target.invitation.id, pass_id: target.passId, used_at: null },
      set: { used_at: row.now },
      require: 'one',
      returning: ['id'],
    });
  g.insertSelect(
    'profile_relationships',
    [
      'id',
      'pass_id',
      'subject_id',
      'subject_link_id',
      'beneficiary_slot',
      'relationship_generation',
      'owner_generation',
      'started_at',
    ],
    [
      row.relationshipId,
      row.passId,
      row.subjectId,
      row.subjectLinkId,
      row.beneficiarySlot,
      row.relationshipGeneration,
      row.ownerGeneration,
      row.now,
    ],
  );
  prepare.write(g);
  await g.commit();
}
