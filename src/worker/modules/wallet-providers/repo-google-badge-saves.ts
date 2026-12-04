import { first, stmt } from '../../platform/db.ts';
import { googlePassClassRejected } from './repo-google-class-write.ts';

/**
 * The two statements `putGoogleCallbackReceipt` adds to its batch (design bl15 §4). Both need the receipt row
 * of this batch, so a replayed nonce counts once; the count needs an active staff badge link on the pass, so
 * an unlinked pass writes no row. The hold sets `held_at` once, when saves less removals reach 2.
 */
export function googleBadgeSaveStmts(
  db: D1Database,
  b: { instanceId: string; orgId: string; mode: string; passId: string },
  event: { receiptId: string; type: 'save' | 'del'; now: number },
): [D1PreparedStatement, D1PreparedStatement] {
  const receipt =
    'EXISTS (SELECT 1 FROM wallet_google_callback_receipts WHERE id = ? AND instance_id = ?)';
  return [
    stmt(
      db,
      `INSERT INTO wallet_google_badge_saves (instance_id, org_id, mode, pass_id, saves, dels)
      SELECT ?, ?, ?, ?, ?, ?
      WHERE ${receipt}
        AND EXISTS (SELECT 1 FROM scan_staff_badges sb
          WHERE sb.pass_id = ? AND sb.org_id = ? AND sb.ended_at IS NULL)
      ON CONFLICT(instance_id) DO UPDATE SET saves = saves + excluded.saves, dels = dels + excluded.dels`,
      [
        b.instanceId,
        b.orgId,
        b.mode,
        b.passId,
        event.type === 'save' ? 1 : 0,
        event.type === 'del' ? 1 : 0,
        event.receiptId,
        b.instanceId,
        b.passId,
        b.orgId,
      ],
    ),
    stmt(
      db,
      `UPDATE wallet_google_badge_saves SET held_at = ?
      WHERE instance_id = ? AND held_at IS NULL AND saves - dels >= 2 AND ${receipt}
      RETURNING instance_id`,
      [event.now, b.instanceId, event.receiptId, b.instanceId],
    ),
  ];
}

/** True when the Google object of this instance was held by a second save. Sticky: no later sync lifts it. */
export async function googleInstanceHeld(db: D1Database, instanceId: string): Promise<boolean> {
  return (
    (await first(
      db,
      'SELECT 1 AS n FROM wallet_google_badge_saves WHERE instance_id = ? AND held_at IS NOT NULL',
      [instanceId],
    )) !== null
  );
}

/** A Google offer is not made for a pass whose class Google rejected or whose live instance is held. */
export async function googleOfferBlocked(db: D1Database, passId: string): Promise<boolean> {
  if (await googlePassClassRejected(db, passId)) return true;
  return (
    (await first(
      db,
      `SELECT 1 AS n FROM wallet_google_badge_saves h
      JOIN wallet_provider_instances i ON i.id = h.instance_id
      WHERE h.pass_id = ? AND h.held_at IS NOT NULL AND i.provider = 'google'
        AND i.retirement_requested_at IS NULL LIMIT 1`,
      [passId],
    )) !== null
  );
}
