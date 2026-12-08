import { AUTO } from '../../../shared/contracts/scanning-sessions-doors.ts';
import { withoutAuto } from '../../../shared/scan-resolve.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { maxNow, type SetValue } from '../../platform/authority-expr.ts';
import type { Logger } from '../../platform/log.ts';
import type { DeriveContext } from './derive-input.ts';
import { ownDeviceKeys } from './own-device-keys.ts';
import { setSessionDeviceTemplates } from './repo-admin-unguarded.ts';
import type { ScanningDeviceRow } from './repo-scanning-devices.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';
import { effectiveSessionSettings } from './scanning-session-dto.ts';
import { withOverrides } from './settings-patch.ts';

/** `follows` steers a screen's live watch; it is not a scanner setting. */
function withoutFollows(overrides: Record<string, unknown>): Record<string, unknown> {
  const { follows: _follows, ...rest } = overrides;
  return rest;
}

/** The devices of a session are exactly these scanners (the set read before the edit). */
export function sessionDevicesAre(sessionId: string, devices: readonly ScanningDeviceRow[]): Check {
  const csv = devices
    .map((d) => d.scanner_id)
    .sort()
    .join(',');
  return tenantCheck(
    'config',
    `(SELECT COALESCE(group_concat(x.scanner_id), '') FROM (SELECT d.scanner_id
      FROM scanning_devices d WHERE d.session_id = ? AND d.org_id = {org} AND d.mode = {mode}
      ORDER BY d.scanner_id) x) = ?`,
    [sessionId, csv],
  );
}

/**
 * Only changed session policy is propagated; metadata never reconstructs the scope. Each device
 * keeps its own overrides over the session settings; the devices are the set read for the edit.
 */
export function addSessionPropagation(
  g: Grant,
  session: ScanningSessionRow,
  devices: readonly ScanningDeviceRow[],
  patch: {
    settings: boolean;
    timeZone: boolean;
    accepts?: { eventId: string | null; templateIds: string[] };
  },
  now: number,
  log: Logger,
  derive: DeriveContext,
): GrantedStatement[] {
  const statements: GrantedStatement[] = [];
  for (const device of devices) {
    const set: Record<string, SetValue> = {};
    if (patch.settings) {
      const sessionRaw = JSON.parse(session.settings);
      const overridesRaw = withoutFollows(JSON.parse(device.overrides));
      const merged = withOverrides(withoutAuto(sessionRaw), withoutAuto(overridesRaw));
      // A stored `auto` never lands on the device row: it takes the value the resolver derives.
      const resolved = effectiveSessionSettings(session, device, derive);
      if (resolved)
        for (const [key, value] of Object.entries({ ...sessionRaw, ...overridesRaw }))
          if (value === AUTO && key in resolved)
            merged[key] = (resolved as Record<string, unknown>)[key];
      // A device's own kiosk settings are not session policy: keep them on every row, so a later switch to Kiosk finds them.
      const own = ownDeviceKeys({ ...device, org_id: session.org_id }, log);
      if (own !== null) set.settings = JSON.stringify({ ...merged, ...own });
    }
    if (patch.timeZone) set.time_zone = session.time_zone;
    if (patch.accepts !== undefined) set.event_id = patch.accepts.eventId;
    if (Object.keys(set).length === 0) continue;
    set.updated_at = maxNow(now);
    statements.push(
      g.update('scanners', {
        set,
        inc: ['setup_revision'],
        where: { id: device.scanner_id },
      }),
    );
  }
  if (patch.accepts !== undefined)
    statements.push(
      ...setSessionDeviceTemplates(
        g,
        devices.map((device) => device.scanner_id),
        patch.accepts.templateIds,
      ),
    );
  return statements;
}

/** Sync only explicitly changed fields to a legacy standalone session (its id is the scanner's). */
export function addScannerPatchSessionSync(
  g: Grant,
  id: string,
  patch: { name?: string; settings?: string; accepts?: string | null; mode?: string },
  now: number,
): GrantedStatement {
  const set: Record<string, SetValue> = { updated_at: maxNow(now) };
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.settings !== undefined) set.settings = patch.settings;
  if (patch.accepts !== undefined) set.accepts = patch.accepts;
  if (patch.mode !== undefined) set.mode = patch.mode;
  return g.update('scanning_sessions', { set, where: { id } });
}
