import type { ManagedHook } from '../../connectors/types.ts';
import { all, batch, run, stmt } from '../../platform/db.ts';

interface HookRow {
  hook_id: string;
  topic: string;
  expires_at: number | null;
}

const toHook = (r: HookRow): ManagedHook => ({
  id: r.hook_id,
  topic: r.topic,
  expiresAt: r.expires_at,
});

export async function listHooks(
  db: D1Database,
  orgId: string,
  connectionId: string,
): Promise<ManagedHook[]> {
  const rows = await all<HookRow>(
    db,
    `SELECT hook_id, topic, expires_at FROM connection_hook_registrations
     WHERE connection_id = ? AND org_id = ? ORDER BY topic, hook_id`,
    [connectionId, orgId],
  );
  return rows.map(toHook);
}

/** The registrations of a connection become exactly `hooks`; ids come from the caller so a replay writes the same rows. */
export async function replaceHooks(
  db: D1Database,
  c: {
    orgId: string;
    connectionId: string;
    hooks: readonly ManagedHook[];
    ids: () => string;
    now: number;
    renewed: boolean;
  },
): Promise<void> {
  await batch(db, [
    stmt(db, 'DELETE FROM connection_hook_registrations WHERE connection_id = ? AND org_id = ?', [
      c.connectionId,
      c.orgId,
    ]),
    ...c.hooks.map((h) =>
      stmt(
        db,
        `INSERT INTO connection_hook_registrations
           (id, org_id, connection_id, hook_id, topic, expires_at, registered_at, renewed_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM connections WHERE id = ? AND org_id = ?)`,
        [
          c.ids(),
          c.orgId,
          c.connectionId,
          h.id,
          h.topic,
          h.expiresAt,
          c.now,
          c.renewed ? c.now : null,
          c.connectionId,
          c.orgId,
        ],
      ),
    ),
  ]);
}

export async function deleteHooks(
  db: D1Database,
  orgId: string,
  connectionId: string,
): Promise<void> {
  await run(
    db,
    'DELETE FROM connection_hook_registrations WHERE connection_id = ? AND org_id = ?',
    [connectionId, orgId],
  );
}

/** Connections with a hook that expires before `before`, oldest first. */
export async function dueForRenewal(
  db: D1Database,
  before: number,
  limit: number,
): Promise<{ connectionId: string }[]> {
  const rows = await all<{ connection_id: string }>(
    db,
    `SELECT connection_id FROM connection_hook_registrations
     WHERE expires_at IS NOT NULL AND expires_at < ?
     GROUP BY connection_id ORDER BY MIN(expires_at) LIMIT ?`,
    [before, limit],
  );
  return rows.map((r) => ({ connectionId: r.connection_id }));
}
