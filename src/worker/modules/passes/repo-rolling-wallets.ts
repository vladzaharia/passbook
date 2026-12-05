import { first } from '../../platform/db.ts';

/** The rolling interval of a pass, or null when it does not roll. */
export async function rollingIntervalOf(
  db: D1Database,
  pass: { id: string; orgId: string },
): Promise<number | null> {
  const r = await first<{ interval_s: number }>(
    db,
    'SELECT interval_s FROM pass_rolling WHERE pass_id = ? AND org_id = ?',
    [pass.id, pass.orgId],
  );
  return r?.interval_s ?? null;
}

/**
 * Whether a live Google copy of the pass's current credential generation is saved, and whether one is held.
 * An instance of an older generation (before Replace codes) counts for neither.
 */
export async function googleWalletRead(
  db: D1Database,
  pass: { id: string; orgId: string },
): Promise<{ saved: boolean; held: boolean }> {
  const r = await first<{ saved: number; held: number }>(
    db,
    `SELECT COALESCE(MAX(i.saved_at IS NOT NULL
        AND (i.holder_removed_at IS NULL OR i.holder_removed_at < i.saved_at)), 0) AS saved,
      COALESCE(MAX(h.held_at IS NOT NULL), 0) AS held
    FROM wallet_provider_instances i
    JOIN passes p ON p.id = i.pass_id AND p.org_id = i.org_id
    LEFT JOIN wallet_google_badge_saves h ON h.instance_id = i.id AND h.org_id = i.org_id
    WHERE i.pass_id = ? AND i.org_id = ? AND i.provider = 'google' AND i.retirement_requested_at IS NULL
      AND i.credential_generation = p.credential_generation`,
    [pass.id, pass.orgId],
  );
  return { saved: r?.saved === 1, held: r?.held === 1 };
}

/** How many devices have the pass registered (Apple refreshes each of them on the rolling schedule). */
export async function appleDeviceCount(
  db: D1Database,
  pass: { id: string; orgId: string },
): Promise<number> {
  const r = await first<{ devices: number }>(
    db,
    `SELECT COUNT(*) AS devices FROM registrations r
    JOIN passes p ON p.id = r.pass_id AND p.org_id = ?
    WHERE r.pass_id = ?`,
    [pass.orgId, pass.id],
  );
  return r?.devices ?? 0;
}
