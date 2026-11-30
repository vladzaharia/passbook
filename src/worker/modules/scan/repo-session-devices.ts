import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type { ScanSurface } from '../../../shared/contracts/scanning-sessions.ts';
import { stmt } from '../../platform/db.ts';
import { scanAuthorizedStmt, withSessionRow } from './repo-read-authority.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';
import type { SessionReadAuthority } from './scanning-session-dto.ts';

export interface SessionDeviceRow {
  id: string;
  name: string;
  surface: ScanSurface;
  lastSeenAt: number | null;
  deviceRole: 'scan' | 'kiosk';
  signedIn: { firstName: string; role: ScanRole } | null;
  lastScanAt: number | null;
  openRequests: number;
  paused: boolean;
  coverage: string[] | null;
}

/**
 * The live scan-role devices of one session, read in one batch with the viewer's fence and the
 * session row as it was read. Null when the fence no longer holds.
 */
export async function scanningSessionDevices(
  db: D1Database,
  row: ScanningSessionRow,
  authority: SessionReadAuthority,
  now: number,
): Promise<SessionDeviceRow[] | null> {
  if (
    !authority ||
    authority.orgId !== row.org_id ||
    authority.mode !== row.mode ||
    (authority.sessionId !== undefined && authority.sessionId !== row.id)
  )
    return null;
  const [authorized, devices] = await db.batch<{
    authorized?: number;
    id?: string;
    name?: string;
    surface?: ScanSurface;
    last_seen_at?: number | null;
    device_role?: 'scan' | 'kiosk';
    staff_name?: string | null;
    staff_role?: ScanRole | null;
    last_scan_at?: number | null;
    open_requests?: number;
    paused_at?: number | null;
    coverage?: string | null;
  }>([
    scanAuthorizedStmt(db, withSessionRow(authority.at(now), row)),
    stmt(
      db,
      `SELECT device.id AS id, device.name AS name, d.effective_surface AS surface,
        device.last_seen_at AS last_seen_at, device.device_role AS device_role,
        staff.name AS staff_name, staff.role AS staff_role, device.paused_at AS paused_at,
        device.coverage AS coverage,
        (SELECT MAX(sc.at) FROM scans sc WHERE sc.scanner_id=device.id AND sc.org_id=device.org_id) AS last_scan_at,
        (SELECT COUNT(*) FROM scan_help_requests h WHERE h.requester_scanner_id=device.id
          AND h.org_id=device.org_id AND h.state IN ('open','claimed')) AS open_requests
      FROM scanning_devices d
      JOIN scanning_sessions x ON x.id=d.session_id AND x.org_id=d.org_id AND x.mode=d.mode
      JOIN scanners device ON device.id=d.scanner_id AND device.org_id=d.org_id AND device.mode=d.mode
      LEFT JOIN scan_staff staff ON staff.id=device.staff_id AND staff.org_id=device.org_id
      WHERE x.id=? AND x.org_id=? AND x.mode=?
        AND device.device_role IN ('scan','kiosk') AND device.revoked_at IS NULL
      ORDER BY device.created_at, device.id LIMIT 50`,
      [row.id, row.org_id, row.mode],
    ),
  ]);
  if (authorized?.results?.[0]?.authorized !== 1) return null;
  return (devices?.results ?? []).map((r) => ({
    id: String(r.id),
    name: String(r.name),
    surface: r.surface as ScanSurface,
    lastSeenAt: r.last_seen_at ?? null,
    deviceRole: r.device_role === 'kiosk' ? 'kiosk' : 'scan',
    signedIn:
      r.staff_name && r.staff_role
        ? { firstName: r.staff_name.trim().split(/\s+/)[0] ?? r.staff_name, role: r.staff_role }
        : null,
    lastScanAt: r.last_scan_at ?? null,
    openRequests: r.open_requests ?? 0,
    paused: r.paused_at != null,
    coverage: r.coverage ? (JSON.parse(r.coverage) as string[]) : null,
  }));
}
