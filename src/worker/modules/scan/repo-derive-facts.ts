import { stmt } from '../../platform/db.ts';

export interface DeriveFactsRow {
  staff: number;
  managers: number;
  bound_manager: number;
}

/**
 * What the door has for the derive table: active non-practice staff (every one has a PIN), managers on
 * duty, and whether a device's bound person is an active manager. Counts only.
 */
export async function readDeriveFacts(
  db: D1Database,
  orgId: string,
  personalStaffId: string | null,
): Promise<DeriveFactsRow> {
  const row = await stmt(
    db,
    `SELECT
       COUNT(*) AS staff,
       COALESCE(SUM(role = 'manager'), 0) AS managers,
       COALESCE(SUM(id = ? AND role = 'manager'), 0) AS bound_manager
     FROM scan_staff WHERE org_id = ? AND disabled_at IS NULL AND practice = 0`,
    [personalStaffId ?? '', orgId],
  ).first<DeriveFactsRow>();
  return row ?? { staff: 0, managers: 0, bound_manager: 0 };
}
