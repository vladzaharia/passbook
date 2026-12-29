import type { AdmissionPreview } from '../../../shared/contracts/scan-parties.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { rawCheck } from '../../platform/authority-checks.ts';
import { exists, notExists } from '../../platform/authority-cond.ts';
import { gt } from '../../platform/authority-expr.ts';
import { all, first } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from '../people/repo-access.ts';
import { currentGuest, type GuestProof, guestChecks } from './repo-party-invites.ts';
import { participantChecks, type Target } from './repo-party-target.ts';

export async function consentedGuests(
  db: D1Database,
  target: Target,
  input: AdmissionPreview,
  ids: string[],
  now: number,
) {
  if (!ids.length) return [];
  return all<{ id: string; expiresAt: number; passId: string; userId: string }>(
    db,
    `SELECT guest.id,guest.expires_at AS expiresAt,guest.pass_id AS passId,guest.user_id AS userId
    FROM admission_preselections guest JOIN admission_guest_invites invite ON invite.id=guest.invite_id AND invite.pass_id=?
      AND invite.owner_generation=? AND invite.relationship_id=? AND invite.relationship_generation=?
      AND ${currentGuest}
    WHERE guest.org_id=? AND guest.mode='test' AND guest.scope_id=? AND guest.scanner_id=? AND guest.session_id=?
      AND guest.operation_key=? AND guest.role='guest' AND guest.pass_id<>? AND guest.revoked_at IS NULL AND guest.consumed_by IS NULL
      AND guest.expires_at>? AND guest.id IN (SELECT value FROM json_each(?)) ORDER BY guest.id`,
    [
      input.passId,
      target.ownerGeneration,
      target.relationshipId,
      target.relationshipGeneration,
      now,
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
  approval: { id: string; expiresAt: number; digest: string; invite: GuestProof | null },
) {
  const now = ctx.clock.now();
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
      ...participantChecks(session, input, target, now, input.role === 'member'),
      ...guestChecks(input, approval.invite, guests, now),
    ],
  });
  const scope = {
    scope_id: input.scopeId,
    scanner_id: input.scannerId,
    session_id: input.sessionId,
    pass_id: input.passId,
  };
  const active = {
    ...scope,
    role: 'member',
    consumed_by: null,
    revoked_at: null,
    expires_at: gt(now),
  };
  const operation = { ...scope, operation_key: input.operationKey };
  const when =
    input.role === 'member'
      ? [
          notExists('admission_preselections', active),
          notExists('admission_preselections', operation),
        ]
      : [];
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
      'invite_id',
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
      approval.invite?.id ?? null,
      JSON.stringify(guests.map((g) => g.id)),
      input.role,
      included,
      included ? target.allowanceId : null,
      included ? target.allowanceRevision : null,
      approval.digest,
      now,
      approval.expiresAt,
    ],
    { when, returning: ['id'] },
  );
  const [inserted] = await g.commit();
  if (inserted?.results.length === 1) return { id: approval.id, expiresAt: approval.expiresAt };

  // Only the identical, still-active operation can recover the original receipt.
  const guard = personalSessionGuard(session, now, true);
  const prior = await first<{ id: string; expiresAt: number }>(
    ctx.env.DB,
    `SELECT id,expires_at AS expiresAt FROM admission_preselections
    WHERE org_id=? AND mode='test' AND scope_id=? AND scanner_id=? AND session_id=? AND pass_id=?
      AND user_id=? AND session_id_hash=? AND operation_key=? AND plan_digest=? AND role='member'
      AND revoked_at IS NULL AND consumed_by IS NULL AND expires_at>? AND ${guard.sql}`,
    [
      target.orgId,
      input.scopeId,
      input.scannerId,
      input.sessionId,
      input.passId,
      session.userId,
      session.sessionId,
      input.operationKey,
      approval.digest,
      now,
      ...guard.params,
    ],
  );
  if (!prior) throw new ConflictError('Choose the current entry again.', 'ADMISSION_CHANGED');
  return prior;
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
