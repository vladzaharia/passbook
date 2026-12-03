import { all, run } from '../../platform/db.ts';

export interface ExpiredSignature {
  id: string;
  key: string;
}

/**
 * A kiosk's own `signatureRetentionDays`, else the pass retention, never above it (K-D10). A scanner that is gone
 * or whose settings are unreadable falls back to the pass retention.
 */
const EFFECTIVE_DAYS = `MIN(COALESCE(
  CASE WHEN s.settings IS NOT NULL AND json_valid(s.settings)
       AND typeof(json_extract(s.settings, '$.kiosk.signatureRetentionDays')) = 'integer'
    THEN json_extract(s.settings, '$.kiosk.signatureRetentionDays') END, ?), ?)`;

const LIVE = `c.signature_key IS NOT NULL AND c.signature_deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h
    WHERE h.released_at IS NULL AND h.org_id = c.org_id AND (h.pass_id IS NULL OR h.pass_id = c.pass_id))`;

/** Orgs that hold live signatures and no org-wide hold, oldest signature first. */
export async function orgsWithSignatures(db: D1Database, limit: number): Promise<string[]> {
  const rows = await all<{ org_id: string }>(
    db,
    `SELECT c.org_id FROM scan_agreement_acceptances c
      WHERE c.signature_key IS NOT NULL AND c.signature_deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM retention_holds h
          WHERE h.released_at IS NULL AND h.org_id = c.org_id AND h.pass_id IS NULL)
      GROUP BY c.org_id ORDER BY MIN(c.accepted_at) LIMIT ?`,
    [limit],
  );
  return rows.map((r) => r.org_id);
}

/** The distinct retention periods in force among an org's live signatures. */
export async function effectiveDaysOf(
  db: D1Database,
  orgId: string,
  passDays: number,
): Promise<number[]> {
  const rows = await all<{ days: number }>(
    db,
    `SELECT DISTINCT ${EFFECTIVE_DAYS} AS days
       FROM scan_agreement_acceptances c LEFT JOIN scanners s ON s.id = c.scanner_id
      WHERE c.org_id = ? AND ${LIVE}`,
    [passDays, passDays, orgId],
  );
  return rows.map((r) => r.days);
}

/** Live signatures of this org under `days` that were accepted before `cutoff`, after the id cursor. */
export async function expiredSignatures(
  db: D1Database,
  q: {
    orgId: string;
    passDays: number;
    days: number;
    cutoff: number;
    afterId: string;
    limit: number;
  },
): Promise<ExpiredSignature[]> {
  const rows = await all<{ id: string; signature_key: string }>(
    db,
    `SELECT c.id, c.signature_key
       FROM scan_agreement_acceptances c LEFT JOIN scanners s ON s.id = c.scanner_id
      WHERE c.org_id = ? AND ${LIVE} AND c.accepted_at < ? AND c.id > ? AND ${EFFECTIVE_DAYS} = ?
      ORDER BY c.id LIMIT ?`,
    [q.orgId, q.cutoff, q.afterId, q.passDays, q.passDays, q.days, q.limit],
  );
  return rows.map((r) => ({ id: r.id, key: r.signature_key }));
}

/** Marks the signatures deleted; only rows still live change. */
export async function markSignaturesDeleted(
  db: D1Database,
  ids: string[],
  now: number,
): Promise<void> {
  if (ids.length === 0) return;
  await run(
    db,
    `UPDATE scan_agreement_acceptances SET signature_deleted_at = ?
      WHERE id IN (${ids.map(() => '?').join(',')}) AND signature_deleted_at IS NULL`,
    [now, ...ids],
  );
}
