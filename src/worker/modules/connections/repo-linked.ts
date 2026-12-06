import { all, first } from '../../platform/db.ts';

// Linked refs of a snapshot connection (passes_connection_ref). The SQL text is built from the constants
// below only; a parameter never switches a filter on or off.

// The last lines are the checks listPassesByRefs drops a pass on: one that fails them is never listed. The
// keyset commitment is one row for the whole database: when it is malformed nothing is listed, so nothing
// is missing either. A pass's transfer_pending is an EXISTS, always 0 or 1, so it needs no filter.
const LIVE = `org_id = ? AND mode = 'live' AND connection_id = ? AND external_ref IS NOT NULL AND status = 'active'
  AND deleted_at IS NULL AND removed_at IS NULL AND test_data_quarantined = 0
  AND typeof(identity_id) = 'text' AND identity_id != ''
  AND typeof(credential_generation) = 'integer' AND credential_generation >= 1
  AND typeof(lifecycle_generation) = 'integer' AND lifecycle_generation >= 0
  AND typeof(template_id) = 'text' AND template_id != ''
  AND typeof(template_version) = 'text' AND template_version != ''
  AND (release_id IS NULL OR release_id != '')
  AND EXISTS (SELECT 1 FROM credential_ref_keyset k WHERE k.id = 1 AND typeof(k.commitment) = 'text'
    AND length(k.commitment) = 64 AND k.commitment NOT GLOB '*[^0-9a-f]*')`;
const NOT_FLAGGED = "AND sync_error_code IS NOT 'RECORD_MISSING'";
// A pass in error was not listed cleanly; a flagged one stays eligible only when the policy voids it.
const NO_ERROR = 'AND sync_error_code IS NULL';
const NO_ERROR_OR_FLAGGED = "AND (sync_error_code IS NULL OR sync_error_code = 'RECORD_MISSING')";
// A bind made at or after `since` is not missing: the listing may have started before it.
const NOT_NEWLY_LINKED = `AND NOT EXISTS (
  SELECT 1 FROM connection_links l
  WHERE l.connection_id = passes.connection_id AND l.object_type = 'record' AND l.local_id = passes.id
    AND l.updated_at >= ?)`;
const NOT_SEEN = 'AND (last_synced_at IS NULL OR last_synced_at < ?)';

/**
 * Linked refs of live, active passes, sorted after `after`: what a snapshot source can have lost. Passes
 * already marked RECORD_MISSING are left out unless `includeFlagged` (the policy is now void).
 */
export async function listLinkedRefsAfter(
  db: D1Database,
  orgId: string,
  connectionId: string,
  after: string,
  limit: number,
  includeFlagged: boolean,
): Promise<string[]> {
  const unflagged = includeFlagged ? '' : NOT_FLAGGED;
  const rows = await all<{ external_ref: string }>(
    db,
    `SELECT external_ref FROM passes
     WHERE ${LIVE} AND external_ref > ? ${unflagged}
     ORDER BY external_ref LIMIT ?`,
    [orgId, connectionId, after, limit],
  );
  return rows.map((r) => r.external_ref);
}

/** Linked refs after `after` that were not stamped, bound or in error since `since`. */
export async function listUnseenRefsAfter(
  db: D1Database,
  orgId: string,
  connectionId: string,
  after: string,
  limit: number,
  since: number,
  includeFlagged: boolean,
): Promise<string[]> {
  const errors = includeFlagged ? NO_ERROR_OR_FLAGGED : NO_ERROR;
  const rows = await all<{ external_ref: string }>(
    db,
    `SELECT external_ref FROM passes
     WHERE ${LIVE} AND external_ref > ? ${errors} ${NOT_SEEN} ${NOT_NEWLY_LINKED}
     ORDER BY external_ref LIMIT ?`,
    [orgId, connectionId, after, since, since, limit],
  );
  return rows.map((r) => r.external_ref);
}

/**
 * Linked passes, those stamped at or after `since`, and the unseen ones (as in `listUnseenRefsAfter`).
 * With `before`, linked and seen count only passes bound before it, and unseen leaves out those bound at
 * or after it; without it, unseen leaves out those bound at or after `since`.
 */
export async function countLinkedSeen(
  db: D1Database,
  orgId: string,
  connectionId: string,
  since: number,
  before: number | undefined,
  includeFlagged: boolean,
): Promise<{ linked: number; seen: number; unseen: number }> {
  const flagged = includeFlagged ? '' : NOT_FLAGGED;
  const errors = includeFlagged ? NO_ERROR_OR_FLAGGED : NO_ERROR;
  const row =
    before === undefined
      ? await first<{ linked: number; seen: number | null }>(
          db,
          `SELECT COUNT(*) AS linked, SUM(last_synced_at >= ?) AS seen FROM passes
           WHERE ${LIVE} ${flagged}`,
          [since, orgId, connectionId],
        )
      : await first<{ linked: number; seen: number | null }>(
          db,
          `SELECT COUNT(*) AS linked, SUM(last_synced_at >= ?) AS seen FROM passes
           WHERE ${LIVE} ${flagged} ${NOT_NEWLY_LINKED}`,
          [since, orgId, connectionId, before],
        );
  const unseen = await first<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM passes
     WHERE ${LIVE} ${errors} ${NOT_SEEN} ${NOT_NEWLY_LINKED}`,
    [orgId, connectionId, since, before ?? since],
  );
  return { linked: row?.linked ?? 0, seen: row?.seen ?? 0, unseen: unseen?.n ?? 0 };
}
