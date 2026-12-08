import { all, first } from '../../platform/db.ts';

/** The org's live (not revoked) screens: a customer screen may be one by arrangement, whatever its device role. */
export function liveOrgScreens(
  db: D1Database,
  orgId: string,
): Promise<{ id: string; mode: string }[]> {
  return all<{ id: string; mode: string }>(
    db,
    'SELECT id, mode FROM scanners WHERE org_id = ? AND revoked_at IS NULL',
    [orgId],
  );
}

export interface CustomerScreenRow {
  id: string;
  device_role: string;
  settings: string;
  setup_revision: number;
}

/** A scanner row as the settings view reads it: its own (setup) settings and revision. */
export function customerScreenRow(
  db: D1Database,
  orgId: string,
  id: string,
): Promise<CustomerScreenRow | null> {
  return first<CustomerScreenRow>(
    db,
    'SELECT id, device_role, settings, setup_revision FROM scanners WHERE org_id = ? AND id = ? AND revoked_at IS NULL',
    [orgId, id],
  );
}
