import { all, first } from '../../platform/db.ts';

/** Active passes of one template in the org and mode whose member number hashes to `lookupHash`; at most 2. */
export async function passesByMember(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  templateId: string,
  lookupHash: string,
): Promise<string[]> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT id FROM passes WHERE org_id = ? AND mode = ? AND template_id = ? AND lookup_hash = ?
       AND status = 'active' AND deleted_at IS NULL AND removed_at IS NULL AND test_data_quarantined = 0
     ORDER BY id LIMIT 2`,
    [orgId, mode, templateId, lookupHash],
  );
  return rows.map((r) => r.id);
}

/** Who a badge notice goes to and what it names: the pass holder's email and its template's name. */
export async function badgePassNotice(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<{ holderEmail: string | null; templateName: string | null } | null> {
  const row = await first<{ holder_email: string | null; template_name: string | null }>(
    db,
    `SELECT p.holder_email, t.name AS template_name FROM passes p
     LEFT JOIN templates t ON t.id = p.template_id
     WHERE p.org_id = ? AND p.id = ? AND p.deleted_at IS NULL`,
    [orgId, passId],
  );
  return row ? { holderEmail: row.holder_email, templateName: row.template_name } : null;
}
