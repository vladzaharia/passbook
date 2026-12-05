import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import { TagWriteCapabilitySchema } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import { all, first } from '../../platform/db.ts';

type Db = D1Database;
type Caps = z.infer<typeof TagWriteCapabilitySchema>;

const SettingsSchema = ScannerSettingsSchema.pick({
  roleWithoutSignIn: true,
  staffSignIn: true,
  tags: true,
});
const STAFF_ROLES = new Set(['door', 'desk', 'manager']);

export interface DeviceFacts {
  id: string;
  name: string;
  sessionName: string | null;
  /** A Scanner or an Operator: the types that may take a tag job (D11). */
  takesJobs: boolean;
  role: 'door' | 'desk' | 'manager' | null;
  assign: 'desk' | 'manager' | 'never';
  operator: boolean;
  busy: boolean;
  caps: Caps | null;
  reportedAt: number | null;
  lastUsedAt: number | null;
}

/** The report a device stored; a value that no longer parses reads as none. */
export function parseCaps(raw: string | null): Caps | null {
  if (raw === null) return null;
  try {
    const r = TagWriteCapabilitySchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function settingsOf(raw: string | null): z.infer<typeof SettingsSchema> | null {
  if (raw === null) return null;
  try {
    const r = SettingsSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/** The org's devices in a mode with what a tag job needs to know of each, for the creator `creatorId`. */
export async function jobDevices(
  db: Db,
  orgId: string,
  mode: Mode,
  creatorId: string,
  now: number,
): Promise<DeviceFacts[]> {
  const rows = await all<{
    id: string;
    name: string;
    settings: string;
    session_name: string | null;
    session_settings: string | null;
    scan_role: number;
    operator: number;
    staff_role: string | null;
    busy: number;
    caps_json: string | null;
    reported_at: number | null;
    last_used: number | null;
  }>(
    db,
    `SELECT s.id, s.name, s.settings, ss.name AS session_name, ss.settings AS session_settings,
       (s.device_role = 'scan') AS scan_role, (d.effective_surface = 'operator') AS operator,
       (SELECT st.role FROM scan_staff st WHERE st.id = s.staff_id AND st.org_id = s.org_id AND st.disabled_at IS NULL) AS staff_role,
       (EXISTS (SELECT 1 FROM nfc_tag_jobs j WHERE j.scanner_id = s.id AND j.state IN ('pending', 'active'))
         OR EXISTS (SELECT 1 FROM tag_enrollments e WHERE e.scanner_id = s.id AND e.state = 'pending' AND e.expires_at > ?)) AS busy,
       c.caps_json, c.reported_at,
       (SELECT max(j.created_at) FROM nfc_tag_jobs j WHERE j.scanner_id = s.id AND j.created_by_id = ?) AS last_used
     FROM scanners s
     LEFT JOIN scanning_devices d ON d.scanner_id = s.id AND d.org_id = s.org_id
     LEFT JOIN scanning_sessions ss ON ss.id = d.session_id AND ss.org_id = d.org_id AND ss.mode = d.mode
     LEFT JOIN nfc_tag_device_caps c ON c.scanner_id = s.id AND c.org_id = s.org_id AND c.mode = s.mode
     WHERE s.org_id = ? AND s.mode = ? AND s.kind = 'device' AND s.revoked_at IS NULL
     ORDER BY s.name COLLATE NOCASE, s.id LIMIT 200`,
    [now, creatorId, orgId, mode],
  );
  return rows.map((r) => {
    const settings = settingsOf(r.session_settings ?? r.settings);
    const role = settings?.staffSignIn
      ? STAFF_ROLES.has(r.staff_role ?? '')
        ? (r.staff_role as 'door' | 'desk' | 'manager')
        : null
      : (settings?.roleWithoutSignIn ?? 'door');
    return {
      id: r.id,
      name: r.name,
      sessionName: r.session_name,
      takesJobs: r.scan_role === 1,
      role: r.scan_role === 1 ? role : null,
      assign: settings?.tags?.assign ?? 'desk',
      operator: r.operator === 1,
      busy: r.busy === 1,
      caps: parseCaps(r.caps_json),
      reportedAt: r.reported_at,
      lastUsedAt: r.last_used,
    };
  });
}

/** A device's stored report, for the job create's own source check. */
export async function storedCaps(
  db: Db,
  scannerId: string,
): Promise<{ caps: Caps | null; reportedAt: number } | null> {
  const r = await first<{ caps_json: string; reported_at: number }>(
    db,
    'SELECT caps_json, reported_at FROM nfc_tag_device_caps WHERE scanner_id = ?',
    [scannerId],
  );
  return r ? { caps: parseCaps(r.caps_json), reportedAt: r.reported_at } : null;
}
