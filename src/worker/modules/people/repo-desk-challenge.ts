import { grantedBatch } from '../../platform/authority-batch.ts';
import { exactlyOne, rowIs } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { KioskDeskHandoff } from '../kiosk/profile-desk-types.ts';
import type { KioskManagerProof } from '../kiosk/profile-manager-proof.ts';
import type { ScanActor } from '../scan/actor.ts';
import { currentReview } from '../scan/repo-profile-checks.ts';
import type { ProfileOverrideAuthority } from '../scan/repo-profile-override.ts';
import { profileManagerChecks } from '../scan/repo-profile-override-authority.ts';
import { scanWriteGrant } from '../scan/scan-write-grant.ts';

export interface DeskPermission {
  mayOpen: number;
  mayReset: number;
  maySkip: number;
  mayCard: number;
  revision: number;
}
export function deskPermission(db: D1Database, actor: ScanActor) {
  return first<DeskPermission>(
    db,
    `SELECT may_open AS mayOpen,may_reset AS mayReset,may_skip AS maySkip,may_card AS mayCard,revision
    FROM profile_desk_permissions WHERE org_id=? AND mode=? AND staff_id=?`,
    [actor.orgId, actor.mode, actor.staff?.id],
  );
}
export interface DeskChallengeRow {
  id: string;
  passId: string;
  tokenHash: string;
  actorDigest: string;
  actionId: string;
  admissionOperationKey: string;
  permissionRevision: number;
  expiresAt: number;
  cancelledAt: number | null;
}
export function existingDeskChallenge(db: D1Database, actor: ScanActor, key: string) {
  return first<DeskChallengeRow>(
    db,
    `SELECT id,pass_id AS passId,token_hash AS tokenHash,actor_digest AS actorDigest,action_id AS actionId,admission_operation_key AS admissionOperationKey,permission_revision AS permissionRevision,expires_at AS expiresAt,cancelled_at AS cancelledAt
    FROM profile_desk_challenges WHERE org_id=? AND mode=? AND scanner_id=? AND session_id=? AND operation_key=?`,
    [actor.orgId, actor.mode, actor.scanner?.id, actor.scanningSession?.id, key],
  );
}
export async function insertDeskChallenge(
  ctx: ServiceContext,
  actor: ScanActor,
  input: {
    id: string;
    passId: string;
    tokenHash: string;
    actorDigest: string;
    actionId: string;
    admissionOperationKey: string;
    key: string;
    expiresAt: number;
    permission: DeskPermission;
    manager: ProfileOverrideAuthority | null;
    kiosk?: KioskDeskHandoff;
  },
) {
  const scanner = actor.scanner;
  const session = actor.scanningSession;
  const staff = actor.staff;
  if (!scanner || !session || !staff) throw new Error('A staff scanner is required.');
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_desk_challenge',
    now,
    target: input.passId,
    tables: [
      'profile_desk_challenges',
      ...(input.manager ? ['profile_override_handoffs'] : []),
      ...(input.kiosk ? ['kiosk_profile_desk_handoffs'] : []),
    ],
    checks: [
      exactlyOne('passes', { id: input.passId }),
      ...(input.manager ? profileManagerChecks(actor, input.manager, now) : []),
      exactlyOne(
        'profile_desk_permissions',
        { staff_id: staff.id, may_open: 1, revision: input.permission.revision },
        undefined,
        'staff',
      ),
    ],
  });
  g.insertSelect(
    'profile_desk_challenges',
    [
      'id',
      'pass_id',
      'scanner_id',
      'session_id',
      'staff_id',
      'permission_revision',
      'actor_digest',
      'action_id',
      'admission_operation_key',
      'operation_key',
      'token_hash',
      'created_at',
      'expires_at',
    ],
    [
      input.id,
      input.passId,
      scanner.id,
      session.id,
      staff.id,
      input.permission.revision,
      input.actorDigest,
      input.actionId,
      input.admissionOperationKey,
      input.key,
      input.tokenHash,
      now,
      input.expiresAt,
    ],
  );
  if (input.manager)
    g.insertSelect(
      'profile_override_handoffs',
      ['override_id', 'pass_id', 'challenge_id'],
      [input.manager.overrideId, input.manager.passId, input.id],
    );
  if (input.kiosk) {
    const { attempt, review, manager } = input.kiosk;
    g.insertSelect(
      'kiosk_profile_desk_handoffs',
      ['pass_id', 'challenge_id', 'attempt_id'],
      [attempt.passId, input.id, attempt.id],
    );
    const guard = scanWriteGrant(ctx, actor, {
      purpose: 'org_mode.scan.profile_desk_challenge',
      now,
      target: attempt.passId,
      checks: [
        ...manager.bindingChecks,
        currentReview(review),
        rowIs(
          'profile_review_attempts',
          attempt.id,
          {
            pass_id: attempt.passId,
            request_id: attempt.requestId,
            relationship_id: attempt.relationshipId,
            relationship_generation: attempt.relationshipGeneration,
            action_id: attempt.actionId,
            operation_key: attempt.operationKey,
            actor_digest: attempt.guestDigest,
            state: attempt.state,
            source_kind: 'code',
          },
          'stale',
        ),
      ],
    });
    await grantedBatch(ctx.env.DB, [guard, g]);
  } else await g.commit();
}

export function kioskDeskHandoff(db: D1Database, actor: ScanActor, challengeId: string) {
  return first<{ attemptId: string; passId: string }>(
    db,
    'SELECT attempt_id AS attemptId,pass_id AS passId FROM kiosk_profile_desk_handoffs WHERE org_id=? AND mode=? AND challenge_id=?',
    [actor.orgId, actor.mode, challengeId],
  );
}

export function challengeForCancel(db: D1Database, actor: ScanActor, id: string) {
  return first<{
    passId: string;
    actorDigest: string;
    cancelKey: string | null;
    cancelledAt: number | null;
  }>(
    db,
    `SELECT pass_id AS passId,actor_digest AS actorDigest,cancel_key AS cancelKey,cancelled_at AS cancelledAt
    FROM profile_desk_challenges WHERE org_id=? AND mode=? AND id=? AND scanner_id=? AND session_id=? AND staff_id=?`,
    [actor.orgId, actor.mode, id, actor.scanner?.id, actor.scanningSession?.id, actor.staff?.id],
  );
}
export async function cancelChallengeWrite(
  ctx: ServiceContext,
  actor: ScanActor,
  permission: DeskPermission,
  passId: string,
  id: string,
  key: string,
  actorDigest: string,
  kiosk?: KioskManagerProof,
) {
  const scanner = actor.scanner;
  const session = actor.scanningSession;
  const staff = actor.staff;
  if (!scanner || !session || !staff) throw new Error('A staff scanner is required.');
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_desk_cancel',
    target: passId,
    now,
    tables: ['profile_desk_challenges'],
    checks: [
      ...(kiosk?.bindingChecks ?? []),
      exactlyOne(
        'profile_desk_permissions',
        { staff_id: staff.id, may_open: 1, revision: permission.revision },
        undefined,
        'staff',
      ),
      tenantCheck(
        'stale',
        `NOT EXISTS(SELECT 1 FROM profile_desk_cases c JOIN profile_desk_proofs p ON p.org_id={org} AND p.mode={mode} AND p.id=c.proof_id
      WHERE c.org_id={org} AND c.mode={mode} AND p.challenge_id=?)`,
        [id],
      ),
    ],
  });
  g.update('profile_desk_challenges', {
    where: {
      id,
      pass_id: passId,
      scanner_id: scanner.id,
      session_id: session.id,
      staff_id: staff.id,
      actor_digest: actorDigest,
      cancelled_at: null,
    },
    set: { cancelled_at: now, cancel_key: key },
    require: 'one',
  });
  await g.commit();
}
