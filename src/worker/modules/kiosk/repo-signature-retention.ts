import { all, run } from '../../platform/db.ts';
import { signatureKey } from './signature-store.ts';

export interface ExpiredSignature {
  id: string;
  key: string;
}

/**
 * The days stored on the acceptance when it was taken, else the kiosk's own `signatureRetentionDays`, else the pass
 * retention; never above the pass retention (K-D10). A row with no snapshot whose scanner is gone or whose
 * settings are unreadable falls back to the pass retention.
 */
const EFFECTIVE_DAYS = `MIN(COALESCE(c.signature_retention_days,
  CASE WHEN s.settings IS NOT NULL AND json_valid(s.settings)
       AND typeof(json_extract(s.settings, '$.kiosk.signatureRetentionDays')) = 'integer'
    THEN json_extract(s.settings, '$.kiosk.signatureRetentionDays') END, ?), ?)`;

const LIVE = `c.signature_key IS NOT NULL AND c.signature_deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h
    WHERE h.released_at IS NULL AND h.org_id = c.org_id AND (h.pass_id IS NULL OR h.pass_id = c.pass_id))`;

/**
 * Orgs after `after` (by id) that hold a live signature accepted before `before` and no org-wide hold. `before`
 * is a floor no retention period undercuts, so an org with nothing old enough never takes a slot.
 */
export async function orgsWithOldSignatures(
  db: D1Database,
  q: { after: string; before: number; limit: number },
): Promise<string[]> {
  const rows = await all<{ org_id: string }>(
    db,
    `SELECT DISTINCT c.org_id FROM scan_agreement_acceptances c
      WHERE c.signature_key IS NOT NULL AND c.signature_deleted_at IS NULL
        AND c.accepted_at < ? AND c.org_id > ?
        AND NOT EXISTS (SELECT 1 FROM retention_holds h
          WHERE h.released_at IS NULL AND h.org_id = c.org_id AND h.pass_id IS NULL)
      ORDER BY c.org_id LIMIT ?`,
    [q.before, q.after, q.limit],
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
  const rows = await all<{ id: string }>(
    db,
    `SELECT c.id
       FROM scan_agreement_acceptances c LEFT JOIN scanners s ON s.id = c.scanner_id
      WHERE c.org_id = ? AND ${LIVE} AND c.accepted_at < ? AND c.id > ? AND ${EFFECTIVE_DAYS} = ?
      ORDER BY c.id LIMIT ?`,
    [q.orgId, q.cutoff, q.afterId, q.passDays, q.passDays, q.days, q.limit],
  );
  return rows.map((r) => ({ id: r.id, key: signatureKey(q.orgId, r.id) }));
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

/** Which of these acceptance ids still hold a live signature. */
export async function liveSignatureIds(
  db: D1Database,
  orgId: string,
  ids: string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await all<{ id: string }>(
    db,
    `SELECT id FROM scan_agreement_acceptances
      WHERE org_id = ? AND signature_key IS NOT NULL AND signature_deleted_at IS NULL
        AND id IN (${ids.map(() => '?').join(',')})`,
    [orgId, ...ids],
  );
  return new Set(rows.map((r) => r.id));
}

/** Org ids after `after`, for the orphan sweep's round robin. */
export async function orgIdsAfter(db: D1Database, after: string, limit: number): Promise<string[]> {
  const rows = await all<{ id: string }>(
    db,
    'SELECT id FROM orgs WHERE id > ? ORDER BY id LIMIT ?',
    [after, limit],
  );
  return rows.map((r) => r.id);
}
