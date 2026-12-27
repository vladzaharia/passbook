import { all, batch, first, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

const eligible = `u.status = 'active'
  AND NOT EXISTS (SELECT 1 FROM auth_identities a WHERE a.user_id = u.id AND a.provider = 'breakglass')`;

interface Cursor {
  revision: number;
  after_user_id: string;
}

export interface AccountPage {
  cursor: Cursor;
  accounts: { id: string; missing: number }[];
  last: boolean;
}

const pageSize = 50;
const day = 24 * 60 * 60 * 1000;

/** Page all users, including disabled accounts, to bound work even across an ineligible range. */
export async function readAccountPage(ctx: ServiceContext): Promise<AccountPage | null> {
  const db = ctx.env.DB;
  const cursor = await first<Cursor>(
    db,
    'SELECT revision, after_user_id FROM people_reconciliation WHERE singleton = 1 AND next_at <= ?',
    [ctx.clock.now()],
  );
  if (!cursor) return null;
  const rows = await all<AccountPage['accounts'][number]>(
    db,
    `SELECT u.id, (p.user_id IS NULL AND ${eligible}) AS missing
     FROM users u LEFT JOIN people p ON p.user_id = u.id
     WHERE u.id > ? ORDER BY u.id LIMIT ?`,
    [cursor.after_user_id, pageSize + 1],
  );
  return { cursor, accounts: rows.slice(0, pageSize), last: rows.length <= pageSize };
}

export async function applyAccountPage(ctx: ServiceContext, page: AccountPage) {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const missing = page.accounts.filter((row) => row.missing);
  const after = page.last ? '' : (page.accounts.at(-1)?.id ?? '');
  const writes = missing.map(({ id }) =>
    stmt(
      db,
      `INSERT INTO people (id, user_id, created_at, updated_at)
       SELECT ?, u.id, ?, ? FROM users u
       WHERE u.id = ? AND ${eligible}
         AND EXISTS (SELECT 1 FROM people_reconciliation WHERE singleton = 1 AND revision = ?)
       ON CONFLICT (user_id) DO NOTHING`,
      [ctx.ids.id(), now, now, id, page.cursor.revision],
    ),
  );
  writes.push(
    stmt(
      db,
      `UPDATE people_reconciliation SET revision = revision + 1, after_user_id = ?, next_at = ?
        WHERE singleton = 1 AND revision = ?`,
      [after, page.last ? now + day : now, page.cursor.revision],
    ),
  );
  const results = await batch(db, writes);
  if (!results.pop()?.meta.changes) return null;
  return {
    scanned: page.accounts.length,
    missing: missing.length,
    created: results.filter((r) => r.meta.changes).length,
    complete: page.last,
  };
}
