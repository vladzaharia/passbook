import { all, chunk, first, placeholders, run } from '../../platform/db.ts';

export interface VoidHold {
  heldAt: number;
  planned: number;
  live: number;
  confirmedUntil: number | null;
}

/** Live passes linked to the connection: the base the share threshold is taken from. */
export async function countLinkedLive(
  db: D1Database,
  orgId: string,
  connectionId: string,
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM passes
     WHERE org_id = ? AND mode = 'live' AND connection_id = ? AND external_ref IS NOT NULL
       AND status = 'active' AND deleted_at IS NULL AND removed_at IS NULL`,
    [orgId, connectionId],
  );
  return row?.n ?? 0;
}

/** Passes this connection voided since `since` (all runs and webhook deliveries). */
export async function countRecentConnectionVoids(
  db: D1Database,
  orgId: string,
  connectionId: string,
  since: number,
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM passes
     WHERE org_id = ? AND mode = 'live' AND connection_id = ? AND status = 'voided'
       AND sync_error_code IN ('RECORD_MISSING', 'RECORD_VOIDED') AND modified_at >= ?`,
    [orgId, connectionId, since],
  );
  return row?.n ?? 0;
}

export async function getVoidHold(
  db: D1Database,
  orgId: string,
  connectionId: string,
): Promise<VoidHold | null> {
  const row = await first<{
    held_at: number;
    planned: number;
    live: number;
    confirmed_until: number | null;
  }>(
    db,
    `SELECT held_at, planned, live, confirmed_until FROM connection_void_holds
     WHERE org_id = ? AND connection_id = ?`,
    [orgId, connectionId],
  );
  return row
    ? {
        heldAt: row.held_at,
        planned: row.planned,
        live: row.live,
        confirmedUntil: row.confirmed_until,
      }
    : null;
}

export async function putVoidHold(
  db: D1Database,
  orgId: string,
  connectionId: string,
  hold: { now: number; planned: number; live: number },
): Promise<void> {
  await run(
    db,
    `INSERT INTO connection_void_holds (connection_id, org_id, held_at, planned, live, confirmed_until)
     VALUES (?, ?, ?, ?, ?, NULL)
     ON CONFLICT (connection_id) DO UPDATE SET held_at = excluded.held_at,
       planned = excluded.planned, live = excluded.live, confirmed_until = NULL
     WHERE connection_void_holds.org_id = ?`,
    [connectionId, orgId, hold.now, hold.planned, hold.live, orgId],
  );
}

/** Confirm lets voids through until `until`; discard drops the hold and any confirmation. */
export async function resolveVoidHold(
  db: D1Database,
  orgId: string,
  connectionId: string,
  until: number | null,
): Promise<boolean> {
  const { changes } =
    until === null
      ? await run(db, `DELETE FROM connection_void_holds WHERE org_id = ? AND connection_id = ?`, [
          orgId,
          connectionId,
        ])
      : await run(
          db,
          `UPDATE connection_void_holds SET confirmed_until = ?
           WHERE org_id = ? AND connection_id = ? AND confirmed_until IS NULL`,
          [until, orgId, connectionId],
        );
  return changes > 0;
}

/** Open holds (not yet confirmed) by connection id, for a page of connections. */
export async function openVoidHolds(
  db: D1Database,
  connectionIds: readonly string[],
): Promise<Map<string, { heldAt: number; planned: number; live: number }>> {
  const out = new Map<string, { heldAt: number; planned: number; live: number }>();
  for (const ids of chunk(connectionIds)) {
    const rows = await all<{
      connection_id: string;
      held_at: number;
      planned: number;
      live: number;
    }>(
      db,
      `SELECT connection_id, held_at, planned, live FROM connection_void_holds
       WHERE confirmed_until IS NULL AND connection_id IN (${placeholders(ids.length)})`,
      [...ids],
    );
    for (const r of rows)
      out.set(r.connection_id, { heldAt: r.held_at, planned: r.planned, live: r.live });
  }
  return out;
}
