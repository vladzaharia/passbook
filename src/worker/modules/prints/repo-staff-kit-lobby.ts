import type { Mode } from '../../../shared/contracts/common.ts';
import { KioskDeviceSettingsSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { all } from '../../platform/db.ts';
import { parseJsonValue } from '../../platform/json-column.ts';

export interface LobbyHours {
  /** The Lobby's own staffed hours (weekly JSON), else its hours, else null. */
  hours: string | null;
  /** What guests read outside them. */
  unstaffedText: string | null;
  /** The Lobby's name, when its own hours were used. */
  name: string | null;
}

/**
 * The staffed hours of the session's paired Lobby: its own staffed hours, else its hours. Null when the
 * session has no paired Lobby, or its settings cannot be read. When several are paired, the newest.
 */
export async function lobbyHours(
  db: D1Database,
  orgId: string,
  mode: Mode,
  sessionId: string,
): Promise<LobbyHours | null> {
  const rows = await all<{ settings: string; name: string }>(
    db,
    `SELECT s.settings, s.name
       FROM scanning_devices d
       JOIN scanners s ON s.id = d.scanner_id AND s.org_id = d.org_id AND s.mode = d.mode
      WHERE d.session_id = ? AND d.org_id = ? AND d.mode = ?
        AND s.device_role = 'kiosk' AND s.revoked_at IS NULL AND s.token_hash IS NOT NULL
      ORDER BY s.created_at DESC`,
    [sessionId, orgId, mode],
  );
  for (const r of rows) {
    const stored = parseJsonValue(r.settings, 'scanners.settings') as
      | { kiosk?: unknown }
      | undefined;
    const parsed = KioskDeviceSettingsSchema.safeParse(stored?.kiosk);
    if (!parsed.success) continue;
    const k = parsed.data;
    const own = k.staffedHours ?? k.hours;
    return {
      hours: own ? JSON.stringify(own) : null,
      unstaffedText: k.help.unstaffedText || null,
      name: own ? r.name : null,
    };
  }
  return null;
}
