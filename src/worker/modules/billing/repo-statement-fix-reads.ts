import { all, first } from '../../platform/db.ts';
import type { CreditChange } from './repo-credit-ledger.ts';

/** Whether a replacement of the statement exists already. */
export const isReplaced = async (db: D1Database, orgId: string, id: string): Promise<boolean> =>
  !!(await first(
    db,
    'SELECT 1 AS one FROM billing_statements WHERE org_id = ? AND replaces_id = ? LIMIT 1',
    [orgId, id],
  ));

/** What the credits a statement holds are now: each unrevoked one gets its amount back, a revoked one stays 0. */
export async function heldCreditState(
  db: D1Database,
  orgId: string,
  held: ReadonlyMap<string, number>,
): Promise<{ giveBack: CreditChange[]; revoked: string[] }> {
  const ids = [...held.keys()];
  if (ids.length === 0) return { giveBack: [], revoked: [] };
  const rows = await all<{ id: string; remaining_minor: number; revoked_at: number | null }>(
    db,
    `SELECT id, remaining_minor, revoked_at FROM billing_credits WHERE org_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
    [orgId, ...ids],
  );
  const giveBack: CreditChange[] = [];
  const revoked: string[] = [];
  for (const r of rows) {
    if (r.revoked_at !== null) revoked.push(r.id);
    else
      giveBack.push({
        id: r.id,
        from: r.remaining_minor,
        to: r.remaining_minor + (held.get(r.id) ?? 0),
      });
  }
  return { giveBack, revoked };
}

/** The newest revision that carries lines: approve and issue bump the statement past it. */
export const lastLineRevision = async (
  db: D1Database,
  orgId: string,
  id: string,
): Promise<number> =>
  (
    await first<{ r: number | null }>(
      db,
      'SELECT MAX(statement_revision) AS r FROM billing_statement_lines WHERE org_id = ? AND statement_id = ?',
      [orgId, id],
    )
  )?.r ?? 0;

/** The `reissue` the next statement of this month and kind takes. */
export const nextReissue = async (
  db: D1Database,
  orgId: string,
  kind: string,
  periodKey: string,
): Promise<number> =>
  ((
    await first<{ r: number | null }>(
      db,
      'SELECT MAX(reissue) AS r FROM billing_statements WHERE org_id = ? AND kind = ? AND period_key = ?',
      [orgId, kind, periodKey],
    )
  )?.r ?? -1) + 1;
