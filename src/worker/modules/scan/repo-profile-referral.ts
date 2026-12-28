import { rowIs } from '../../platform/authority-checks.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

export interface Referral {
  id: string;
  passId: string;
  attemptId: string;
  scannerId: string;
  sessionId: string;
  staffId: string | null;
  staffRole: string | null;
  actorDigest: string;
  locatorHash: string;
  mintKey: string;
  state: 'open' | 'used' | 'cancelled';
  createdAt: number;
  expiresAt: number;
  exchangeKey: string | null;
  helpId: string | null;
  consumedAt: number | null;
  needsLevel: 'low' | 'medium' | 'high' | 'top' | null;
}
const selection = `SELECT id,pass_id passId,attempt_id attemptId,scanner_id scannerId,session_id sessionId,staff_id staffId,staff_role staffRole,
 actor_digest actorDigest,locator_hash locatorHash,mint_key mintKey,state,created_at createdAt,expires_at expiresAt,
 exchange_key exchangeKey,help_id helpId,consumed_at consumedAt,needs_level needsLevel FROM profile_help_referrals`;
export function referralByAttempt(db: D1Database, actor: ScanActor, attemptId: string) {
  return first<Referral>(
    db,
    `${selection} WHERE org_id=? AND mode=? AND attempt_id=? AND scanner_id=? AND session_id=?`,
    [actor.orgId, actor.mode, attemptId, actor.scanner?.id, actor.scanningSession?.id],
  );
}
export function referralByHash(db: D1Database, actor: ScanActor, hash: string) {
  return first<Referral>(
    db,
    `${selection} WHERE org_id=? AND mode=? AND locator_hash=? AND scanner_id=? AND session_id=?`,
    [actor.orgId, actor.mode, hash, actor.scanner?.id, actor.scanningSession?.id],
  );
}
export async function insertReferral(ctx: ServiceContext, actor: ScanActor, r: Referral) {
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_referral_mint',
    target: r.passId,
    now,
    tables: ['profile_help_referrals'],
    checks: [
      rowIs('profile_review_attempts', r.attemptId, {
        pass_id: r.passId,
        scanner_id: r.scannerId,
        session_id: r.sessionId,
        actor_digest: r.actorDigest,
      }),
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM profile_review_attempts attempt WHERE attempt.org_id={org} AND attempt.mode={mode}
      AND attempt.id=? AND attempt.pass_id=? AND attempt.state IN ('waiting','closed') AND attempt.expires_at>=?)`,
        [r.attemptId, r.passId, r.expiresAt],
      ),
    ],
  });
  g.insertSelect(
    'profile_help_referrals',
    [
      'id',
      'pass_id',
      'attempt_id',
      'scanner_id',
      'session_id',
      'staff_id',
      'staff_role',
      'actor_digest',
      'locator_hash',
      'mint_key',
      'state',
      'created_at',
      'expires_at',
    ],
    [
      r.id,
      r.passId,
      r.attemptId,
      r.scannerId,
      r.sessionId,
      r.staffId,
      r.staffRole,
      r.actorDigest,
      r.locatorHash,
      r.mintKey,
      'open',
      r.createdAt,
      r.expiresAt,
    ],
  );
  await g.commit();
}
export async function dispatchReferral(
  ctx: ServiceContext,
  actor: ScanActor,
  r: Referral,
  key: string,
  helpId: string,
  needsLevel: 'low' | 'medium' | 'high' | 'top',
) {
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_referral_exchange',
    target: r.passId,
    now,
    tables: ['profile_help_referrals'],
    checks: [
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM profile_help_referrals ref JOIN profile_review_attempts attempt
      ON attempt.org_id={org} AND attempt.mode={mode} AND attempt.pass_id=ref.pass_id AND attempt.id=ref.attempt_id
      JOIN passes pass ON pass.org_id={org} AND pass.mode={mode} AND pass.id=ref.pass_id
      JOIN profile_relationships rel ON rel.org_id={org} AND rel.mode={mode} AND rel.pass_id=pass.id AND rel.id=attempt.relationship_id AND rel.relationship_generation=attempt.relationship_generation AND rel.ended_at IS NULL
      JOIN pass_profile_policy_epochs epoch ON epoch.org_id={org} AND epoch.mode={mode} AND epoch.pass_id=pass.id
      WHERE ref.org_id={org} AND ref.mode={mode} AND ref.id=? AND ref.state='open' AND ref.expires_at>?
      AND attempt.expires_at>? AND attempt.state IN ('waiting','closed') AND attempt.actor_digest=ref.actor_digest
      AND attempt.owner_generation=pass.owner_generation AND attempt.credential_generation=pass.credential_generation
      AND attempt.lifecycle_generation=pass.lifecycle_generation AND attempt.policy_epoch=epoch.epoch
      AND pass.status='active' AND pass.deleted_at IS NULL AND pass.removed_at IS NULL AND pass.test_data_quarantined=0
      AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers transfer WHERE transfer.pass_id=pass.id AND transfer.state='pending'))`,
        [r.id, now, now],
      ),
      tenantCheck(
        'limit',
        `(SELECT COUNT(*) FROM scan_help_requests h WHERE h.org_id={org} AND h.mode={mode} AND h.requester_scanner_id=? AND h.raised_at>?)<20
      AND (SELECT COUNT(*) FROM scan_help_requests h WHERE h.org_id={org} AND h.mode={mode} AND h.requester_scanner_id=? AND h.state IN ('open','claimed'))<3
      AND (SELECT COUNT(*) FROM scan_help_requests h WHERE h.org_id={org} AND h.mode={mode} AND h.session_id=? AND h.state IN ('open','claimed'))<100`,
        [r.scannerId, now - 600000, r.scannerId, r.sessionId],
      ),
    ],
  });
  g.update('profile_help_referrals', {
    where: { id: r.id, pass_id: r.passId, attempt_id: r.attemptId, state: 'open' },
    set: {
      state: 'used',
      exchange_key: key,
      help_id: helpId,
      consumed_at: now,
      needs_level: needsLevel,
    },
    require: 'one',
  });
  g.assert('lineage', [
    exists('profile_help_referrals', {
      id: r.id,
      state: 'used',
      help_id: helpId,
      exchange_key: key,
    }),
  ]);
  await g.commit();
}
export async function cancelReferralWrite(ctx: ServiceContext, actor: ScanActor, r: Referral) {
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_referral_cancel',
    target: r.passId,
    now,
    tables: ['profile_help_referrals'],
    checks: [
      rowIs('profile_help_referrals', r.id, {
        pass_id: r.passId,
        attempt_id: r.attemptId,
        actor_digest: r.actorDigest,
        state: 'open',
      }),
    ],
  });
  g.update('profile_help_referrals', {
    where: { id: r.id, pass_id: r.passId, attempt_id: r.attemptId, state: 'open' },
    set: { state: 'cancelled' },
    require: 'one',
  });
  await g.commit();
}
