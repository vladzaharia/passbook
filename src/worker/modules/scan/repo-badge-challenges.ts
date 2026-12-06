import type { BadgeFactor } from '../../../shared/contracts/assurance.ts';
import { all, first } from '../../platform/db.ts';

export type BadgeChallengePurpose = 'sign_in' | 'step_up' | 'override';

/** A badge read waiting for its PIN, or an override waiting for the Manager. Holds ids and hashes only. */
export interface BadgeChallengeRow {
  id: string;
  orgId: string;
  scannerId: string;
  staffId: string | null;
  badgeId: string | null;
  purpose: BadgeChallengePurpose;
  factor: BadgeFactor | null;
  requestHash: string | null;
  summaryHash: string | null;
  createdAt: number;
  expiresAt: number;
  /** The staff epoch read when the challenge was issued; null when no person was bound. */
  staffAuthEpoch: number | null;
  /** What the first read fenced on, committed again at the PIN step (`0472`); null on an override. */
  fence: ChallengeFence | null;
}

/** The parts of a `BadgeFence` a challenge keeps: the rest is read again at the PIN step. */
export interface ChallengeFence {
  bindingId: string | null;
  credentialGeneration: number;
  lifecycleGeneration: number;
  configRevision: number;
}

interface Raw {
  id: string;
  org_id: string;
  scanner_id: string;
  staff_id: string | null;
  badge_id: string | null;
  purpose: BadgeChallengePurpose;
  factor: BadgeFactor | null;
  request_hash: string | null;
  summary_hash: string | null;
  created_at: number;
  expires_at: number;
  staff_auth_epoch: number | null;
  binding_id: string | null;
  credential_generation: number | null;
  lifecycle_generation: number | null;
  config_revision: number | null;
}

const COLUMNS = `id, org_id, scanner_id, staff_id, badge_id, purpose, factor, request_hash, summary_hash, created_at, expires_at,
  staff_auth_epoch, binding_id, credential_generation, lifecycle_generation, config_revision`;

const toRow = (r: Raw): BadgeChallengeRow => ({
  id: r.id,
  orgId: r.org_id,
  scannerId: r.scanner_id,
  staffId: r.staff_id,
  badgeId: r.badge_id,
  purpose: r.purpose,
  factor: r.factor,
  requestHash: r.request_hash,
  summaryHash: r.summary_hash,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  staffAuthEpoch: r.staff_auth_epoch,
  fence:
    r.credential_generation === null ||
    r.lifecycle_generation === null ||
    r.config_revision === null
      ? null
      : {
          bindingId: r.binding_id,
          credentialGeneration: r.credential_generation,
          lifecycleGeneration: r.lifecycle_generation,
          configRevision: r.config_revision,
        },
});

export interface CreateBadgeChallengeInput {
  id: string;
  scannerId: string;
  staffId: string | null;
  badgeId: string | null;
  purpose: BadgeChallengePurpose;
  factor: BadgeFactor | null;
  requestHash?: string | null;
  summaryHash?: string | null;
  fence?: ChallengeFence;
  now: number;
  ttlMs: number;
}

/** The challenge insert as a statement, so it can ride the batch that consumes a SUN counter (`grantedBatchWith`'s `before`). */
export function badgeChallengeStmt(
  db: D1Database,
  orgId: string,
  input: CreateBadgeChallengeInput,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO scan_badge_challenges
       (id, org_id, scanner_id, staff_id, badge_id, purpose, factor, request_hash, summary_hash, created_at, expires_at,
        staff_auth_epoch, binding_id, credential_generation, lifecycle_generation, config_revision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
       (SELECT auth_epoch FROM scan_staff WHERE id = ? AND org_id = ?), ?, ?, ?, ?)`,
    )
    .bind(
      input.id,
      orgId,
      input.scannerId,
      input.staffId,
      input.badgeId,
      input.purpose,
      input.factor,
      input.requestHash ?? null,
      input.summaryHash ?? null,
      input.now,
      input.now + input.ttlMs,
      input.staffId,
      orgId,
      input.fence?.bindingId ?? null,
      input.fence?.credentialGeneration ?? null,
      input.fence?.lifecycleGeneration ?? null,
      input.fence?.configRevision ?? null,
    );
}

export async function createBadgeChallenge(
  db: D1Database,
  orgId: string,
  input: CreateBadgeChallengeInput,
): Promise<{ id: string; expiresAt: number }> {
  await badgeChallengeStmt(db, orgId, input).run();
  return { id: input.id, expiresAt: input.now + input.ttlMs };
}

/**
 * Takes the challenge exactly once: only for the device and purpose it was made for, and only before
 * it expires. Null for an unknown, used, expired or foreign challenge; the caller cannot tell which.
 * `staffId` and `requestHash` must equal the challenge's (null matches null); a challenge made for a
 * known person is refused once that person's `auth_epoch` has moved (a disable, a role change, a PIN change).
 */
export async function consumeBadgeChallenge(
  db: D1Database,
  orgId: string,
  input: {
    id: string;
    scannerId: string;
    purpose: BadgeChallengePurpose;
    now: number;
    staffId: string | null;
    requestHash: string | null;
  },
): Promise<BadgeChallengeRow | null> {
  const row = await first<Raw>(
    db,
    `UPDATE scan_badge_challenges SET consumed_at = ?
     WHERE id = ? AND org_id = ? AND scanner_id = ? AND purpose = ?
       AND consumed_at IS NULL AND expires_at > ?
       AND staff_id IS ? AND request_hash IS ?
       AND (staff_auth_epoch IS NULL
            OR staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = scan_badge_challenges.staff_id))
     RETURNING ${COLUMNS}`,
    [
      input.now,
      input.id,
      orgId,
      input.scannerId,
      input.purpose,
      input.now,
      input.staffId,
      input.requestHash,
    ],
  );
  return row ? toRow(row) : null;
}

/** Deletes the org's challenges that expired before `before`, used or not; returns how many went. */
export async function purgeBadgeChallenges(
  db: D1Database,
  orgId: string,
  before: number,
): Promise<number> {
  const rows = await all<{ id: string }>(
    db,
    'DELETE FROM scan_badge_challenges WHERE org_id = ? AND expires_at <= ? RETURNING id',
    [orgId, before],
  );
  return rows.length;
}

/** Open (unused, unexpired) challenges of one device, for a cap on how many a device may hold. */
export async function listOpenBadgeChallenges(
  db: D1Database,
  orgId: string,
  scannerId: string,
  now: number,
): Promise<BadgeChallengeRow[]> {
  const rows = await all<Raw>(
    db,
    `SELECT ${COLUMNS} FROM scan_badge_challenges
     WHERE org_id = ? AND scanner_id = ? AND consumed_at IS NULL AND expires_at > ?
     ORDER BY created_at DESC LIMIT 50`,
    [orgId, scannerId, now],
  );
  return rows.map(toRow);
}

/**
 * A live challenge's row for the device it was made for, without taking it: the PIN step does not know
 * whose challenge it is, and `consumeBadgeChallenge` needs the person to match. Null for any other
 * device and for one that is used or expired, so a dead challenge never reaches the PIN.
 */
export async function peekBadgeChallenge(
  db: D1Database,
  orgId: string,
  scannerId: string,
  id: string,
  now: number,
): Promise<BadgeChallengeRow | null> {
  const row = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM scan_badge_challenges
     WHERE id = ? AND org_id = ? AND scanner_id = ? AND consumed_at IS NULL AND expires_at > ?`,
    [id, orgId, scannerId, now],
  );
  return row ? toRow(row) : null;
}

/** PIN tries one challenge allows, a right one included; the next is a dead challenge. */
export const CHALLENGE_PIN_TRIES = 3;

/**
 * Counts one PIN try on a live challenge, before the PIN is looked at. False once the tries are
 * spent, the challenge is used or expired, or it is not this device's.
 */
export async function takeBadgeChallengeTry(
  db: D1Database,
  orgId: string,
  scannerId: string,
  id: string,
  now: number,
): Promise<boolean> {
  const row = await first<{ id: string }>(
    db,
    `UPDATE scan_badge_challenges SET attempts = attempts + 1
     WHERE id = ? AND org_id = ? AND scanner_id = ? AND consumed_at IS NULL AND expires_at > ?
       AND attempts < ?
     RETURNING id`,
    [id, orgId, scannerId, now, CHALLENGE_PIN_TRIES],
  );
  return row !== null;
}
