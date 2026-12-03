import { IdpError } from './types.ts';

export interface GroupRow {
  key: string;
  kind: 'role' | 'custom' | 'adopted';
  state: 'pending' | 'live' | 'abandoned' | 'deleting' | 'deleted' | 'gone';
  groupId: string | null;
  name: string;
  friendlyName: string | null;
  createdByBinding: boolean;
  createdAt: number;
  missingSince: number | null;
}

const GROUP = `key, kind, state, group_id AS groupId, name, friendly_name AS friendlyName, created_by_binding AS createdByBinding, created_at AS createdAt, missing_since AS missingSince`;

export async function listGroupRows(db: D1Database): Promise<GroupRow[]> {
  const { results } = await db
    .prepare(`SELECT ${GROUP} FROM idp_groups ORDER BY created_at, key`)
    .all<Omit<GroupRow, 'createdByBinding'> & { createdByBinding: number }>();
  return results.map((r) => ({ ...r, createdByBinding: r.createdByBinding === 1 }));
}

/** The intent, written before the POST. */
export async function insertIntent(
  db: D1Database,
  row: {
    key: string;
    kind: 'role' | 'custom';
    name: string;
    friendly: string;
    ref: string;
    at: number;
  },
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO idp_groups (key, kind, state, name, friendly_name, created_by_binding, ref, created_at) VALUES (?, ?, 'pending', ?, ?, 1, ?, ?)",
    )
    .bind(row.key, row.kind, row.name, row.friendly, row.ref, row.at)
    .run();
}

/** An abandoned role intent taken up again: same key, name and friendly name, so the row stays as it was written. */
export async function reviveIntent(db: D1Database, key: string, ref: string): Promise<void> {
  await db
    .prepare(
      "UPDATE idp_groups SET state = 'pending', ref = ? WHERE key = ? AND state = 'abandoned' AND kind = 'role'",
    )
    .bind(ref, key)
    .run();
}

/**
 * The row a key already has, ready for its group: an abandoned role intent is revived. `null` when the key is free;
 * a conflict when the row is another group's, pending (another call holds it), live, or not a role intent.
 */
export async function takeIntent(
  db: D1Database,
  want: { key: string; name: string; friendly: string | null; ref: string },
): Promise<GroupRow | null> {
  const row = (await listGroupRows(db)).find((x) => x.key === want.key) ?? null;
  if (!row) return null;
  if (
    row.name !== want.name ||
    (want.friendly !== null && row.friendlyName !== want.friendly) ||
    row.kind !== 'role' ||
    row.state !== 'abandoned'
  )
    throw new IdpError('IDP_CONFLICT', 'This group key is already recorded.');
  await reviveIntent(db, want.key, want.ref);
  return row;
}

/** Marks the intent live; a row that is not pending is a conflict, never a silent no-op. */
export async function setGroupLive(db: D1Database, key: string, groupId: string): Promise<void> {
  const res = await db
    .prepare(
      "UPDATE idp_groups SET state = 'live', group_id = ? WHERE key = ? AND state = 'pending'",
    )
    .bind(groupId, key)
    .run();
  if (res.meta.changes !== 1)
    throw new IdpError('IDP_CONFLICT', 'The group intent was not pending.');
}

export async function abandonIntent(db: D1Database, key: string): Promise<void> {
  await db
    .prepare("UPDATE idp_groups SET state = 'abandoned' WHERE key = ? AND state = 'pending'")
    .bind(key)
    .run();
}

export async function setGroupDeleting(db: D1Database, key: string): Promise<void> {
  await db
    .prepare("UPDATE idp_groups SET state = 'deleting' WHERE key = ? AND state = 'live'")
    .bind(key)
    .run();
}

export async function setGroupDeleted(db: D1Database, key: string, at: number): Promise<void> {
  await db
    .prepare(
      "UPDATE idp_groups SET state = 'deleted', deleted_at = ? WHERE key = ? AND state = 'deleting'",
    )
    .bind(at, key)
    .run();
}

/** First sight of an adopted group: its live name is recorded once. */
export async function recordAdopted(
  db: D1Database,
  key: string,
  groupId: string,
  name: string,
  at: number,
): Promise<void> {
  await db
    .prepare(
      "INSERT OR IGNORE INTO idp_groups (key, kind, state, group_id, name, created_by_binding, created_at) VALUES (?, 'adopted', 'live', ?, ?, 0, ?)",
    )
    .bind(key, groupId, name, at)
    .run();
}

/** The owner deleted a custom group the binding made: it drops out of the registry and its key stays used. */
export async function setGroupGone(db: D1Database, key: string): Promise<void> {
  await db
    .prepare("UPDATE idp_groups SET state = 'gone' WHERE key = ? AND state = 'live'")
    .bind(key)
    .run();
}

/** A delete that did not go ahead: the group is live again. */
export async function setGroupLiveAgain(db: D1Database, key: string): Promise<void> {
  await db
    .prepare("UPDATE idp_groups SET state = 'live' WHERE key = ? AND state = 'deleting'")
    .bind(key)
    .run();
}

/** Records the first miss, or clears it when the group is found. */
export async function setMissingSince(
  db: D1Database,
  key: string,
  at: number | null,
): Promise<void> {
  await db.prepare('UPDATE idp_groups SET missing_since = ? WHERE key = ?').bind(at, key).run();
}

/** A group marked gone was found again under its id. */
export async function setGroupBack(db: D1Database, key: string): Promise<void> {
  await db
    .prepare(
      "UPDATE idp_groups SET state = 'live', missing_since = NULL WHERE key = ? AND state = 'gone'",
    )
    .bind(key)
    .run();
}

/** A group that already exists in Polaris ID, recorded once as a role group (a protected one, or an adopted writable one). Never changed after. */
export async function recordRoleGroup(
  db: D1Database,
  row: { key: string; groupId: string; name: string; ref: string; at: number },
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO idp_groups (key, kind, state, group_id, name, created_by_binding, ref, created_at) VALUES (?, 'role', 'live', ?, ?, 0, ?, ?)",
    )
    .bind(row.key, row.groupId, row.name, row.ref, row.at)
    .run();
}
