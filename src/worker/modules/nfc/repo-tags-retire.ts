import type { Mode } from '../../../shared/contracts/common.ts';
import { all, first, type SqlValue } from '../../platform/db.ts';

/** The tags a bulk retire names: every tag a device keyed, or these ids. */
export type RetireSelection = { keyedBy: string } | { tagIds: readonly string[] };

/** What a device still exposes: its current keying record, on a tag that is still active. */
export const KEYED_EXPOSED_SQL = "k.status = 'keyed' AND t.status = 'active'";

const ACTIVE = (sel: RetireSelection): { from: string; where: string; params: SqlValue[] } =>
  'keyedBy' in sel
    ? {
        from: 'nfc_tag_keying k JOIN nfc_tags t ON t.id = k.tag_id',
        where: `k.org_id = ? AND k.mode = ? AND k.scanner_id = ? AND ${KEYED_EXPOSED_SQL}`,
        params: [sel.keyedBy],
      }
    : {
        from: 'nfc_tags t',
        where:
          "t.org_id = ? AND t.mode = ? AND t.id IN (SELECT value FROM json_each(?)) AND t.status = 'active'",
        params: [JSON.stringify(sel.tagIds)],
      };

/** The next active tags of the selection, in id order. Another org's ids are never matched. */
export async function activeToRetire(
  db: D1Database,
  orgId: string,
  mode: Mode,
  sel: RetireSelection,
  limit: number,
): Promise<string[]> {
  const q = ACTIVE(sel);
  const rows = await all<{ id: string }>(
    db,
    `SELECT t.id FROM ${q.from} WHERE ${q.where} ORDER BY t.id LIMIT ?`,
    [orgId, mode, ...q.params, limit],
  );
  return rows.map((r) => r.id);
}

/** How many active tags of the selection are left. */
export async function activeRemaining(
  db: D1Database,
  orgId: string,
  mode: Mode,
  sel: RetireSelection,
): Promise<number> {
  const q = ACTIVE(sel);
  const r = await first<{ n: number }>(db, `SELECT count(*) AS n FROM ${q.from} WHERE ${q.where}`, [
    orgId,
    mode,
    ...q.params,
  ]);
  return r?.n ?? 0;
}

/** How many of these ids are tags of this org and mode, whatever their status. */
export async function tagsKnown(
  db: D1Database,
  orgId: string,
  mode: Mode,
  ids: readonly string[],
): Promise<number> {
  const r = await first<{ n: number }>(
    db,
    'SELECT count(*) AS n FROM nfc_tags WHERE org_id = ? AND mode = ? AND id IN (SELECT value FROM json_each(?))',
    [orgId, mode, JSON.stringify(ids)],
  );
  return r?.n ?? 0;
}
