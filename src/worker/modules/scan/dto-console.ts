import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import {
  type ScannerSettings,
  ScannerSettingsSchema,
  TimeZoneSchema,
} from '../../../shared/contracts/scan.ts';
import { ScanListQuerySchema, type ScannerDto } from '../../../shared/contracts/scanners.ts';
import { appearanceOf, audienceOf } from '../../../shared/scan-defaults.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import type { ConsoleScannerRow } from './repo-scanners.ts';
import { staffLimitsOf } from './staff-limits.ts';

/** "Online" in the console: seen within two minutes. */
export const ONLINE_MS = 120_000;

/** What a new scanner starts with. Anything a console save leaves out stays here. */
export const DEFAULT_SETTINGS: ScannerSettings = {
  flow: 'auto',
  defaultActionId: null,
  roleWithoutSignIn: 'door',
  staffSignIn: false,
  letInAgain: 'anyone',
  reader: 'none',
  lookup: true,
  offline: false,
  dailyAmount: null,
};

/** Null when the blob does not parse or fails the schema. */
function readSettings(raw: string): ScannerSettings | null {
  try {
    const parsed = ScannerSettingsSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch {
    // A blob that does not parse reads as the defaults; the guard applies its own strict posture.
  }
  return null;
}

export function parseSettings(raw: string): ScannerSettings {
  return readSettings(raw) ?? DEFAULT_SETTINGS;
}

/** The console shows each device's effective appearance and audience, role defaults applied. */
export function withRoleDefaults(
  settings: ScannerSettings,
  role: Parameters<typeof appearanceOf>[0],
): ScannerSettings {
  return {
    ...settings,
    appearance: appearanceOf(role, settings),
    monitorAudience: audienceOf(settings),
  };
}

/** Start of the local day in `timeZone`, to the second (a DST day can be an hour off). */
export function dayStartMs(timeZone: string, now: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(now);
  const at = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const sinceMidnight = (at('hour') * 3600 + at('minute') * 60 + at('second')) * 1000;
  return now - sinceMidnight - (now % 1000);
}

/** "iPhone · Safari", from the user agent. Never stores the agent string itself. */
export function deviceLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  const device = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Macintosh/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux|CrOS/.test(ua)
              ? 'Linux'
              : 'Device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /(?:CriOS|Chrome)\//.test(ua)
      ? 'Chrome'
      : /(?:FxiOS|Firefox)\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : null;
  return browser ? `${device} · ${browser}` : device;
}

function statusOf(row: ConsoleScannerRow): ScannerDto['status'] {
  if (row.revokedAt !== null) return 'revoked';
  return row.hasToken ? 'paired' : 'not_paired';
}

/** A kiosk's binding has its own short limits and is never extended past its cap. */
const bound = (row: ConsoleScannerRow, now: number): boolean => {
  const { idleMs, maxMs } = staffLimitsOf(row.deviceRole);
  const cap = (row.staffSince ?? 0) + maxMs;
  const end = isKioskRole(row.deviceRole) ? cap : (row.staffUntil ?? cap);
  return row.staffId !== null && now - (row.staffSeenAt ?? 0) <= idleMs && now <= end;
};

export function scannerDto(row: ConsoleScannerRow, now: number, today: number): ScannerDto {
  const stored = readSettings(row.settings);
  return {
    id: row.id,
    orgId: row.orgId,
    mode: row.mode,
    kind: row.kind,
    deviceRole: row.deviceRole,
    ownership: row.ownership,
    personalStaffId: row.personalStaffId,
    name: row.name,
    // The scanner row's own scope; `scanner-views.ts` shows a session device its session's admits.
    accepts: row.eventId
      ? { eventId: row.eventId }
      : row.templateIds.length > 0
        ? { templateIds: row.templateIds }
        : null,
    settings: withRoleDefaults(stored ?? DEFAULT_SETTINGS, row.deviceRole),
    ...(stored ? {} : { settingsInvalid: true }),
    timeZone: row.timeZone,
    status: statusOf(row),
    online: row.lastSeenAt !== null && now - row.lastSeenAt <= ONLINE_MS && row.revokedAt === null,
    pairedAt: row.pairedAt,
    pairedLabel: row.pairedLabel,
    lastSeenAt: row.lastSeenAt,
    expiresAt: row.expiresAt,
    staff:
      row.staffId && row.staffName && bound(row, now)
        ? { id: row.staffId, name: row.staffName }
        : null,
    today,
    createdAt: row.createdAt,
  };
}

/** An export names its org and a window; the other filters of the list apply. */
export const ScanExportQuerySchema = ScanListQuerySchema.omit({
  cursor: true,
  limit: true,
  createdAfter: true,
  createdBefore: true,
}).extend({
  orgId: IdSchema,
  from: z.coerce.number().int().nonnegative(),
  to: z.coerce.number().int().nonnegative(),
  timeZone: TimeZoneSchema.optional(),
});
