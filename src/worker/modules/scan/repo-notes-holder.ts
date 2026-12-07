import { first } from '../../platform/db.ts';

/** True when the pass's credential moved to another holder after `since` (a transfer, pending or done). */
export async function holderChangedSince(
  db: D1Database,
  orgId: string,
  passId: string,
  since: number,
): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    'SELECT 1 AS n FROM pass_credential_transfers WHERE org_id = ? AND pass_id = ? AND requested_at > ? LIMIT 1',
    [orgId, passId, since],
  );
  return row !== null;
}
