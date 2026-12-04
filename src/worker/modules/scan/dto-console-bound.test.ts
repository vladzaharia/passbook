import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, scannerDto } from './dto-console.ts';
import type { ConsoleScannerRow } from './repo-scanners.ts';
import { STAFF_MAX_MS } from './staff-binding.ts';

const H = 3_600_000;
const T0 = 1_000_000_000_000;
const row = (staffUntil: number | null, seen: number): ConsoleScannerRow =>
  ({
    id: 's1',
    orgId: 'o',
    mode: 'live',
    kind: 'device',
    deviceRole: 'scan',
    ownership: 'shared',
    personalStaffId: null,
    name: 'Door',
    eventId: null,
    settings: '{}',
    timeZone: 'UTC',
    hasToken: true,
    pairedAt: null,
    pairedLabel: null,
    expiresAt: null,
    lastSeenAt: null,
    revokedAt: null,
    staffId: 'p1',
    staffName: 'Sam',
    staffSince: T0,
    staffSeenAt: seen,
    staffUntil,
    pairExpiresAt: null,
    hasPairCode: false,
    templateIds: [],
    createdAt: 0,
    updatedAt: 0,
    configEpoch: 0,
    credentialEpoch: 0,
  }) as ConsoleScannerRow;
const who = (r: ConsoleScannerRow, now: number) => scannerDto(r, now, 0).staff;

describe('console staff binding end', () => {
  it('ends 12 h after sign-in with no staffUntil', () => {
    expect(who(row(null, T0 + STAFF_MAX_MS - 1000), T0 + STAFF_MAX_MS)).not.toBeNull();
    expect(who(row(null, T0 + STAFF_MAX_MS + 1000), T0 + STAFF_MAX_MS + 1001)).toBeNull();
  });

  it('honors an extended staffUntil past 12 h', () => {
    const until = T0 + STAFF_MAX_MS + H;
    const now = T0 + STAFF_MAX_MS + 30 * 60_000;
    expect(who(row(until, now), now)).toEqual({ id: 'p1', name: 'Sam' });
    expect(who(row(until, until + 1), until + 1)).toBeNull();
  });

  it('ends at an earlier staffUntil', () => {
    expect(who(row(T0 + H, T0 + H + 1000), T0 + H + 1001)).toBeNull();
  });

  it('ends a kiosk binding by the kiosk limits: 60 s idle, 5 minutes in all', () => {
    const kiosk = (r: ConsoleScannerRow): ConsoleScannerRow =>
      ({ ...r, deviceRole: 'kiosk' }) as unknown as ConsoleScannerRow;
    expect(who(kiosk(row(null, T0 + 30_000)), T0 + 60_000)).not.toBeNull();
    expect(who(kiosk(row(null, T0 + 30_000)), T0 + 100_000)).toBeNull();
    expect(who(kiosk(row(null, T0 + 4 * 60_000)), T0 + 4 * 60_000 + 1000)).not.toBeNull();
    expect(who(kiosk(row(T0 + H, T0 + 5 * 60_000 + 1000)), T0 + 5 * 60_000 + 2000)).toBeNull();
  });
});

describe('console settings fallback', () => {
  const flag = (settings: string) => scannerDto({ ...row(null, 0), settings }, T0, 0);
  it('flags bad JSON and schema failures with role defaults', () => {
    for (const raw of ['{not json', '{"acceptAllTemplates":"yes"}']) {
      const dto = flag(raw);
      expect(dto.settingsInvalid).toBe(true);
      expect(dto.settings).toBeDefined();
    }
  });
  it('has no flag for a valid blob', () => {
    expect('settingsInvalid' in flag(JSON.stringify(DEFAULT_SETTINGS))).toBe(false);
  });
});
