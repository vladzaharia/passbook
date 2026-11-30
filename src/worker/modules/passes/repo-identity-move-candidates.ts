import { all, first } from '../../platform/db.ts';

/**
 * Why a pass cannot move faithfully and stays on its identity, or NULL: the one place a reason is decided, for
 * the plan, the dry run and the void's re-check (`stillMovable`). A connection owns the serial it syncs. A tag
 * bound to the holder (not the pass) is anchored on a pass its owner holds. Everything else a pass carries is
 * copied or re-pointed (`identity-move-state.ts`). A Google or Samsung copy is named by a hash of the pass id,
 * so it cannot follow: the replacement is offered a new one, and the void waits only for a copy a device holds
 * (`repo-identity-move-wallet.ts`).
 */
export const KEPT = `CASE WHEN p.connection_id IS NOT NULL THEN 'connection'
  WHEN EXISTS (SELECT 1 FROM tag_bindings b WHERE b.pass_id = p.id AND b.scope = 'user'
    AND b.ended_at IS NULL) THEN 'user_tag' END`;

const PENDING_TRANSFER = `EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending')`;

/** A `MoveScope.brandId` that selects the organization's own passes (brand_id IS NULL). Ids are UUIDs, so no brand collides. */
export const ORG_SCOPE = 'org';

/** Optional scopes of a move: only one brand's passes (or the organization's), only one template's. */
export interface MoveScope {
  brandId: string | null;
  templateId: string | null;
}
const NO_SCOPE: MoveScope = { brandId: null, templateId: null };

/** The filters that are present, as AND clauses with their arguments. */
function scopeOf(s: MoveScope): { sql: string; args: string[] } {
  const sql: string[] = [];
  const args: string[] = [];
  if (s.brandId === ORG_SCOPE) sql.push('AND p.brand_id IS NULL');
  else if (s.brandId !== null) {
    sql.push('AND p.brand_id = ?');
    args.push(s.brandId);
  }
  if (s.templateId !== null) {
    sql.push('AND p.template_id = ?');
    args.push(s.templateId);
  }
  return { sql: sql.join(' '), args };
}

const LIVE_ACTIVE = `p.org_id = ? AND p.identity_id = ? AND p.mode = 'live' AND p.status = 'active'
  AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined = 0
  AND NOT EXISTS (SELECT 1 FROM pass_moves m WHERE m.old_pass_id = p.id)`;

export interface Candidate {
  id: string;
  /** Why the pass stays where it is; null when it moves. */
  reason: string | null;
}

/** Active Live passes on `identityId` with no move yet, after `after`, in id order. */
export function candidates(
  db: D1Database,
  q: { orgId: string; identityId: string; after: string; limit: number; scope?: MoveScope },
): Promise<Candidate[]> {
  const sc = scopeOf(q.scope ?? NO_SCOPE);
  return all<Candidate>(
    db,
    `SELECT p.id, ${KEPT} AS reason FROM passes p
     WHERE ${LIVE_ACTIVE} ${sc.sql} AND p.id > ? AND NOT ${PENDING_TRANSFER}
     ORDER BY p.id LIMIT ?`,
    [q.orgId, q.identityId, ...sc.args, q.after, q.limit],
  );
}

export interface MoveCounts {
  /** Passes that would move. */
  passes: number;
  /** Of those, the ones with a device registration. */
  registered: number;
  holders: number;
  /** Passes that stay on the old identity, by reason. A pending transfer counts as `transfer`. */
  kept: Record<string, number>;
}

/** The dry run: what a move would touch, and what stays. */
export async function countCandidates(
  db: D1Database,
  orgId: string,
  identityId: string,
  scope: MoveScope = NO_SCOPE,
): Promise<MoveCounts> {
  const sc = scopeOf(scope);
  const rows = await all<{ reason: string | null; n: number; registered: number; holders: number }>(
    db,
    `SELECT CASE WHEN ${PENDING_TRANSFER} THEN 'transfer' ELSE ${KEPT} END AS reason, count(*) AS n,
       coalesce(sum(EXISTS (SELECT 1 FROM registrations r WHERE r.pass_id = p.id)), 0) AS registered,
       count(DISTINCT p.holder_email) AS holders
     FROM passes p WHERE ${LIVE_ACTIVE} ${sc.sql} GROUP BY 1`,
    [orgId, identityId, ...sc.args],
  );
  const counts: MoveCounts = { passes: 0, registered: 0, holders: 0, kept: {} };
  for (const r of rows) {
    if (r.reason === null)
      Object.assign(counts, { passes: r.n, registered: r.registered, holders: r.holders });
    else counts.kept[r.reason] = r.n;
  }
  return counts;
}

/** The reason the pass stays, read at the moment of the void; null when it can still move. */
export async function keptReason(db: D1Database, passId: string): Promise<string | null> {
  const row = await first<{ reason: string | null }>(
    db,
    `SELECT ${KEPT} AS reason FROM passes p WHERE p.id = ?`,
    [passId],
  );
  return row?.reason ?? null;
}
