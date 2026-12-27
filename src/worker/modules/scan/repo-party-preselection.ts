import type { AdmissionPreview } from '../../../shared/contracts/scan-parties.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { rawCheck } from '../../platform/authority-checks.ts';
import { exists } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { personalSessionGuard } from '../people/repo-access.ts';
import { type GuestProof, guestChecks } from './repo-party-invites.ts';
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
    `SELECT x.id,x.expires_at AS expiresAt,x.pass_id AS passId,x.user_id AS userId
    FROM admission_preselections x JOIN admission_guest_invites invite ON invite.id=x.invite_id AND invite.pass_id=?
      JOIN ticket_reservations ticket ON ticket.scope_id=x.scope_id AND ticket.pass_id=x.pass_id
      AND ticket.state='held' AND (ticket.expires_at IS NULL OR ticket.expires_at>?)
    WHERE x.org_id=? AND x.mode='test' AND x.scope_id=? AND x.scanner_id=? AND x.session_id=?
      AND x.operation_key=? AND x.role='guest' AND x.pass_id<>? AND x.revoked_at IS NULL AND x.consumed_by IS NULL
      AND x.expires_at>? AND x.id IN (SELECT value FROM json_each(?)) ORDER BY x.id`,
    [
      input.passId,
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
      ...participantChecks(session, input, target, now),
      ...guestChecks(input, approval.invite, guests, now),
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
