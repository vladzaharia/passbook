import { all } from '../../platform/db.ts';

/** The org's live (not revoked) customer-screen devices. */
export function liveCustomerScreens(
  db: D1Database,
  orgId: string,
): Promise<{ id: string; mode: string }[]> {
  return all<{ id: string; mode: string }>(
    db,
    "SELECT id, mode FROM scanners WHERE org_id = ? AND device_role = 'customer' AND revoked_at IS NULL",
    [orgId],
  );
}
