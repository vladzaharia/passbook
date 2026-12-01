import { first } from '../../platform/db.ts';
import { TRY_REQUIRED_SCOPES } from './key-scopes.ts';

/**
 * The sandbox key the person holds now, if any. A revoked or expired one does not count: it was shown once, and is
 * gone. Neither does one that lacks a scope a try token needs (`tryKeyOf` would refuse it too): Make then answers
 * with a new key where it would answer `SANDBOX_KEY_SHOWN` for a key nothing can use.
 */
export const liveSandboxKeyOf = (
  db: D1Database,
  orgId: string,
  userId: string,
  name: string,
  now: number,
  required: readonly string[] = TRY_REQUIRED_SCOPES,
) =>
  first<{ id: string; name: string }>(
    db,
    `SELECT id, name FROM api_keys WHERE org_id = ?1 AND created_by = ?2 AND name = ?3 AND kind = 'personal'
       AND mode = 'test' AND revoked_at IS NULL AND retire_at IS NULL AND restricted = 0 AND parent_key_id IS NULL
       AND (expires_at IS NULL OR expires_at > ?4)
       AND NOT EXISTS (SELECT 1 FROM json_each(?5) r
                       WHERE r.value NOT IN (SELECT s.value FROM json_each(api_keys.scopes) s))
     ORDER BY created_at LIMIT 1`,
    [orgId, userId, name, now, JSON.stringify(required)],
  );

/** Keys a delete will revoke: every key of the org that is still live. */
export const liveKeyCount = async (db: D1Database, orgId: string): Promise<number> =>
  (
    await first<{ n: number }>(
      db,
      'SELECT COUNT(*) AS n FROM api_keys WHERE org_id = ? AND revoked_at IS NULL',
      [orgId],
    )
  )?.n ?? 0;

/** Passes the purge's void pass still has to do: every live pass that is not voided yet. */
export const unvoidedPassCount = async (db: D1Database, orgId: string): Promise<number> =>
  (
    await first<{ n: number }>(
      db,
      `SELECT COUNT(*) AS n FROM passes WHERE org_id = ? AND deleted_at IS NULL
         AND NOT (removed_at IS NOT NULL AND status = 'voided')`,
      [orgId],
    )
  )?.n ?? 0;

/** Test passes a reset visits, soft-deleted ones too. */
export const resetPassTotal = async (db: D1Database, orgId: string): Promise<number> =>
  (
    await first<{ n: number }>(
      db,
      "SELECT COUNT(*) AS n FROM passes WHERE org_id = ? AND mode = 'test'",
      [orgId],
    )
  )?.n ?? 0;

/** Captured webhook calls a reset removes. */
export const captureTotal = async (db: D1Database, orgId: string, stamp: number): Promise<number> =>
  (
    await first<{ n: number }>(
      db,
      'SELECT COUNT(*) AS n FROM webhook_captures WHERE org_id = ? AND created_at <= ?',
      [orgId, stamp],
    )
  )?.n ?? 0;

/** An org id already in use (a deleted sandbox's org keeps its row): a retried create must not insert it again. */
export const orgExists = async (db: D1Database, orgId: string): Promise<boolean> =>
  (await first(db, 'SELECT 1 AS x FROM orgs WHERE id = ?', [orgId])) !== null;
