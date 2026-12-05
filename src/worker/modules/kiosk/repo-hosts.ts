import type { Mode } from '../../../shared/contracts/common.ts';
import { all, first, run, type SqlValue } from '../../platform/db.ts';

export interface HostRow {
  id: string;
  orgId: string;
  mode: Mode;
  displayName: string;
  email: string;
  notify: boolean;
  active: boolean;
  createdAt: number;
}

interface RawHost {
  id: string;
  org_id: string;
  mode: Mode;
  display_name: string;
  email: string;
  notify: number;
  active: number;
  created_at: number;
}

const COLUMNS = 'id, org_id, mode, display_name, email, notify, active, created_at';

const toHost = (r: RawHost): HostRow => ({
  id: r.id,
  orgId: r.org_id,
  mode: r.mode,
  displayName: r.display_name,
  email: r.email,
  notify: r.notify === 1,
  active: r.active === 1,
  createdAt: r.created_at,
});

/** `%`, `_` and the escape itself match literally in a name search. */
const likeOf = (q: string) => `%${escapeLike(q)}%`;
const escapeLike = (q: string) => q.replace(/[\\%_]/g, '\\$&');

export const hostById = async (
  db: D1Database,
  orgId: string,
  id: string,
): Promise<HostRow | null> => {
  const row = await first<RawHost>(
    db,
    `SELECT ${COLUMNS} FROM scan_hosts WHERE id = ? AND org_id = ?`,
    [id, orgId],
  );
  return row ? toHost(row) : null;
};

/** The org a host row belongs to, for a route that must authorize against it before it may read it. */
export const hostOrgIdOf = async (db: D1Database, id: string): Promise<string | null> =>
  (await first<{ org_id: string }>(db, 'SELECT org_id FROM scan_hosts WHERE id = ?', [id]))
    ?.org_id ?? null;

export async function listHostRows(
  db: D1Database,
  q: {
    orgId: string;
    mode: Mode;
    q?: string | undefined;
    cursor?: string | undefined;
    limit: number;
  },
): Promise<HostRow[]> {
  const params: SqlValue[] = [q.orgId, q.mode];
  let where = 'org_id = ? AND mode = ?';
  if (q.q) {
    where += " AND display_name LIKE ? ESCAPE '\\'";
    params.push(likeOf(q.q));
  }
  if (q.cursor) {
    where += ' AND id < ?';
    params.push(q.cursor);
  }
  params.push(q.limit + 1);
  const rows = await all<RawHost>(
    db,
    `SELECT ${COLUMNS} FROM scan_hosts WHERE ${where} ORDER BY id DESC LIMIT ?`,
    params,
  );
  return rows.map(toHost);
}

/** What a kiosk may see of the hosts: active ones of its own org and mode, by the start of a word in the name (after a space, hyphen or apostrophe, straight or curly), never the email. */
export const pickerRows = (
  db: D1Database,
  q: { orgId: string; mode: Mode; q: string },
): Promise<{ id: string; displayName: string }[]> =>
  all<{ id: string; display_name: string }>(
    db,
    `SELECT id, display_name FROM scan_hosts
     WHERE org_id = ? AND mode = ? AND active = 1 AND (display_name LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\')
     ORDER BY display_name, id LIMIT 5`,
    [
      q.orgId,
      q.mode,
      `${escapeLike(q.q)}%`,
      `% ${escapeLike(q.q)}%`,
      `%-${escapeLike(q.q)}%`,
      `%'${escapeLike(q.q)}%`,
      `%’${escapeLike(q.q)}%`,
    ],
  ).then((rows) => rows.map((r) => ({ id: r.id, displayName: r.display_name })));

export const insertHost = (db: D1Database, h: HostRow) =>
  run(db, `INSERT INTO scan_hosts (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [
    h.id,
    h.orgId,
    h.mode,
    h.displayName,
    h.email,
    h.notify ? 1 : 0,
    h.active ? 1 : 0,
    h.createdAt,
  ]);

export const updateHost = (db: D1Database, h: HostRow) =>
  run(
    db,
    `UPDATE scan_hosts SET display_name = ?, email = ?, notify = ?, active = ?
     WHERE id = ? AND org_id = ? AND mode = ?`,
    [h.displayName, h.email, h.notify ? 1 : 0, h.active ? 1 : 0, h.id, h.orgId, h.mode],
  );

/** Whether the org is open: a suspended or closed org sends no mail. */
export const orgIsActive = async (db: D1Database, orgId: string): Promise<boolean> =>
  (await first(db, "SELECT 1 AS ok FROM orgs WHERE id = ? AND status = 'active'", [orgId])) !==
  null;
