import type { Mode } from '../../../shared/contracts/common.ts';
import { all, first } from '../../platform/db.ts';

/** The keyset facts a key job needs, read once at create and again at every step. */
export interface PageKeyset {
  id: string;
  perTag: boolean;
  programmable: boolean;
  disabled: boolean;
  pageKeying: boolean;
  /** A station key is bound to it (`api_key_keysets`). */
  bound: boolean;
}

export async function pageKeysetOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<PageKeyset | null> {
  const r = await first<{
    id: string;
    per_tag: number;
    programmable: number;
    disabled_at: number | null;
    page_keying: number;
    bound: number;
  }>(
    db,
    `SELECT s.id, s.per_tag, s.programmable, s.disabled_at, s.page_keying,
       EXISTS (SELECT 1 FROM api_key_keysets b WHERE b.keyset_id = s.id) AS bound
       FROM nfc_tag_keysets s WHERE s.id = ? AND s.org_id = ? AND s.mode = ?`,
    [id, orgId, mode],
  );
  return (
    r && {
      id: r.id,
      perTag: r.per_tag === 1,
      programmable: r.programmable === 1,
      disabled: r.disabled_at !== null,
      pageKeying: r.page_keying === 1,
      bound: r.bound === 1,
    }
  );
}

/** The org's only live page-keying keyset in this mode, when a create names none. */
export async function onlyPageKeyset(
  db: D1Database,
  orgId: string,
  mode: Mode,
): Promise<string | null> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT id FROM nfc_tag_keysets WHERE org_id = ? AND mode = ? AND page_keying = 1 AND disabled_at IS NULL LIMIT 2`,
    [orgId, mode],
  );
  return rows.length === 1 ? (rows[0]?.id ?? null) : null;
}
