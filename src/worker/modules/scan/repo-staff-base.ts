import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type { ScanCameraSetting } from '../../../shared/contracts/scan-base.ts';
import { stmt } from '../../platform/db.ts';

type Db = D1Database;

export interface StaffBase {
  id: string;
  orgId: string;
  name: string;
  role: ScanRole;
  pinSetAt: number;
  pinResetRequired: boolean;
  disabledAt: number | null;
  cameraDefault?: ScanCameraSetting;
  identify: boolean;
}

/** Stored camera defaults and identify flags by staff id: the activity read is at SQLite's column limit, so this runs on the zones trip. */
export async function readStaffFlags(
  db: Db,
  orgId: string,
): Promise<Map<string, { cameraDefault: ScanCameraSetting | null; identify: boolean }>> {
  const { results } = await stmt(
    db,
    'SELECT id, camera_default, identify FROM scan_staff WHERE org_id = ? AND (camera_default IS NOT NULL OR identify = 1)',
    [orgId],
  ).all<{ id: string; camera_default: ScanCameraSetting | null; identify: number }>();
  return new Map(
    results.map((r) => [r.id, { cameraDefault: r.camera_default, identify: !!r.identify }]),
  );
}

/** The account itself, with no activity: what a mutation answers when the activity read is unavailable. */
export async function getStaffBase(db: Db, orgId: string, id: string): Promise<StaffBase | null> {
  const r = await stmt(
    db,
    'SELECT id, org_id, name, role, pin_set_at, pin_reset_required, disabled_at, camera_default, identify FROM scan_staff WHERE id = ? AND org_id = ?',
    [id, orgId],
  ).first<{
    id: string;
    org_id: string;
    name: string;
    role: ScanRole;
    pin_set_at: number;
    pin_reset_required: number;
    disabled_at: number | null;
    camera_default: ScanCameraSetting | null;
    identify: number;
  }>();
  return r
    ? {
        id: r.id,
        orgId: r.org_id,
        name: r.name,
        role: r.role,
        pinSetAt: r.pin_set_at,
        pinResetRequired: r.pin_reset_required === 1,
        disabledAt: r.disabled_at,
        identify: r.identify === 1,
        ...(r.camera_default ? { cameraDefault: r.camera_default } : {}),
      }
    : null;
}
