import { describe, expect, it } from 'vitest';
import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import type { ScanSetupPreset } from '../../../shared/contracts/scan-setup-intent.ts';
import { ScanDeviceOverridesSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { AUTO, autoDoorShape } from '../../../shared/contracts/scanning-sessions-doors.ts';
import { ARRANGEMENT_KEYS } from '../../../shared/scan-arrangements.ts';
import { BASELINE_INPUT, deriveAll } from '../../../shared/scan-derive.ts';
import { PRESET_SPECS } from '../../../shared/scan-setup-presets.ts';
import type { DeriveContext } from './derive-input.ts';
import { DEFAULT_SETTINGS, parseSettings } from './dto-console.ts';
import type { ScanningDeviceRow } from './repo-scanning-devices.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';
import {
  effectiveSessionSettings,
  projectedDeviceSettings,
  type ResolvedSessionScope,
} from './scanning-session-dto.ts';
import { CREATION_SETTINGS } from './scanning-session-insert.ts';
import { withOverrides } from './settings-patch.ts';

const BASELINE_DERIVE: DeriveContext = {
  derived: deriveAll(BASELINE_INPUT),
  facts: { boundManager: false },
};

// The effective and projected settings as they read before the resolver (C2's 9d398d7c71), kept verbatim.
function legacyEffective(session: ScanningSessionRow, device?: ScanningDeviceRow | null) {
  try {
    const overrides = ScanDeviceOverridesSchema.safeParse(
      device ? JSON.parse(device.overrides) : {},
    );
    if (!overrides.success) return null;
    const settings = ScannerSettingsSchema.safeParse(
      withOverrides(JSON.parse(session.settings), overrides.data),
    );
    return settings.success ? settings.data : null;
  } catch {
    return null;
  }
}
function legacyProjected(
  session: ScanningSessionRow,
  device: ScanningDeviceRow,
  scope: ResolvedSessionScope,
) {
  const settings = legacyEffective(session, device);
  if (!settings)
    return { ...parseSettings(device.settings), acceptAllTemplates: false, lookup: false };
  return scope.restricted ? { ...settings, acceptAllTemplates: false } : settings;
}

// Intended difference (M5): a stored `auto` on a door-contract key reads as unset. Before, it failed
// the parse and locked the read. The oracle reads the same blob without those keys.
const AUTO_KEYS = new Set(Object.keys(autoDoorShape));
function stripAuto(json: string): string {
  try {
    const v: unknown = JSON.parse(json);
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return json;
    const kept = Object.entries(v).filter(([k, x]) => !(x === AUTO && AUTO_KEYS.has(k)));
    return JSON.stringify(Object.fromEntries(kept));
  } catch {
    return json;
  }
}
const oracleSession = (s: ScanningSessionRow) => ({ ...s, settings: stripAuto(s.settings) });
const oracleDevice = (d: ScanningDeviceRow) => ({ ...d, overrides: stripAuto(d.overrides) });

type Blob = Record<string, unknown>;
const base = DEFAULT_SETTINGS as Blob;
const STAFF_ID = '01900000-0000-7000-8000-000000000001';

function presetSession(id: ScanSetupPreset): Blob {
  const spec = PRESET_SPECS[id];
  const by = spec.scanners.by;
  return {
    ...base,
    ...structuredClone(spec.more),
    staffSignIn: by === 'staff',
    ...(by === 'anyone' ? { roleWithoutSignIn: spec.scanners.as } : {}),
    ...(spec.offlineList ? { offline: true, whenOffline: 'list' } : {}),
  };
}
function presetDevices(id: ScanSetupPreset): Blob[] {
  return PRESET_SPECS[id].devices.map((d) => ({
    ...(d.reader === 'barcode' ? { reader: 'barcode' } : {}),
    ...(d.direction ? { direction: d.direction } : {}),
    ...(d.layout === 'operator' ? { lookup: true, showPhoto: true } : {}),
  }));
}

const PRESETS = Object.keys(PRESET_SPECS) as ScanSetupPreset[];
const variants: Blob[] = [
  { staffSignIn: true },
  { roleWithoutSignIn: 'desk' },
  { letInAgain: 'manager' },
  { letInAgain: 'never' },
  ...['stop', 'decide', 'list'].map((whenOffline) => ({ offline: true, whenOffline })),
  { approvals: 'desk' },
  { approvals: 'managers' },
  { hardLimit: true },
  { hardLimit: false },
  { acceptAllTemplates: true },
  { acceptAllTemplates: false },
  { checkIn: { mode: 'daily', acceptedCodes: ['live', 'secure-nfc'] } },
  { checkIn: { mode: 'single', validFrom: 1_000, validUntil: 2_000, days: 2 } },
  { checkIn: { durationMinutes: 90, durationFrom: 'first_scan' } },
  { tags: { types: ['standard'], confirmBasic: 'manager', offlineRecordMaxAge: 30 } },
  { tags: { assign: 'never', assignAll: 'never', chooseSeconds: 0 } },
  { customer: { greet: true, showReady: true, welcome: 'Hi' } },
  { display: { arrangement: ARRANGEMENT_KEYS[0], customer: { buddy: true } } },
  // C2: a session's Screen group sits under a device's display, key by key.
  {
    display: { customer: { buddy: false, scenes: 'lively', brightness: { ready: 80, idle: 20 } } },
  },
  { display: { arrangement: ARRANGEMENT_KEYS[1], customer: { buddy: true, preset: 'auto' } } },
  { display: { customer: 'nope' } },
  { future: 1, checkIn: { mode: 'unlimited' } },
  { identify: 'default', camera: 'off', appearance: 'dark', monitorAudience: 'staff' },
  { sound: true, resultFrame: null, dailyAmount: 5, direction: 'both' },
  { resultFrame: true, defaultActionId: 'x', flow: 'choose', lookup: false, showPhoto: false },
  { reader: 'nfc' },
];
const unreadable: (Blob | string)[] = [
  { ...base, flow: undefined },
  { ...base, letInAgain: 'sometimes' },
  { ...base, tags: { offlineRecordMaxAge: 'soon' } },
  { ...base, checkIn: { acceptedCodes: 'live' } },
  { ...base, checkIn: { acceptedCodes: [] } },
  'nope',
  'null',
  '[]',
  '"string"',
];
// `auto` reads on any key: an optional one is unset, a required one takes its derived value (P1-e). The legacy read still locks on both.
const readsWithAuto: Blob[] = [{ ...base, showPhoto: 'auto', camera: 'auto' }];
const requiredWithAuto: Blob[] = [
  { ...base, reader: 'auto' },
  { ...base, lookup: 'auto', staffSignIn: 'auto', showPhoto: 'auto' },
];
const autoBlobs = [...readsWithAuto, ...requiredWithAuto];
const SESSIONS: string[] = [
  base,
  CREATION_SETTINGS as Blob,
  ...PRESETS.map(presetSession),
  ...variants.map((v) => ({ ...base, ...v })),
  ...variants.map((v) => ({ ...(CREATION_SETTINGS as Blob), staffSignIn: true, ...v })),
  ...unreadable,
  ...readsWithAuto,
].map((s) => (typeof s === 'string' ? s : JSON.stringify(s)));

const overrideCases: (Blob | string)[] = [
  {},
  { flow: 'choose' },
  { flow: 'auto' },
  { display: { arrangement: 'auto', customer: { preset: 'auto' } } },
  { reader: 'barcode' },
  { reader: 'nfc' },
  { reader: 'none' },
  { direction: 'in' },
  { direction: 'out' },
  { lookup: true },
  { lookup: false },
  { showPhoto: true },
  { showPhoto: false },
  { monitorAudience: 'staff' },
  { appearance: 'light' },
  ...ARRANGEMENT_KEYS.map((arrangement) => ({ display: { arrangement } })),
  { display: { customer: { preset: 'zzz', buddy: false, scenes: 'nope' } } },
  { display: {} },
  { display: { customer: { buddy: true } } },
  { display: { arrangement: ARRANGEMENT_KEYS[0], customer: { scenes: 'off' } } },
  { display: { customer: {} } },
  { follows: [STAFF_ID] },
  { identify: 'allowed', camera: 'off' },
  { reader: 'auto' },
  { lookup: 'auto', camera: 'auto' },
  ...PRESETS.flatMap(presetDevices),
  // Refused by the overrides schema: the whole read locks.
  { staffSignIn: true },
  { checkIn: { mode: 'single' } },
  'nope',
];
const ROWS: Partial<ScanningDeviceRow>[] = [
  { device_role: 'scan', surface: 'phone' as never, ownership: 'shared', personal_staff_id: null },
  { device_role: 'scan', surface: 'operator' as never, ownership: 'shared' },
  { device_role: 'customer', ownership: 'shared' },
  { device_role: 'kiosk', ownership: 'shared' },
  // A bound manager's Personal device: the exemption is a device fact, not live on this read yet.
  { device_role: 'scan', ownership: 'personal', personal_staff_id: STAFF_ID },
];
const DEVICE_SETTINGS = [JSON.stringify(DEFAULT_SETTINGS), 'nope'];

const session = (settings: string) => ({ settings }) as ScanningSessionRow;
const scope = (restricted: boolean) => ({ restricted }) as ResolvedSessionScope;

const devices: ScanningDeviceRow[] = overrideCases.flatMap((o, n) => {
  const row = ROWS[n % ROWS.length] as Partial<ScanningDeviceRow>;
  return DEVICE_SETTINGS.map(
    (settings) =>
      ({
        ...row,
        overrides: typeof o === 'string' ? o : JSON.stringify(o),
        settings,
      }) as ScanningDeviceRow,
  );
});

describe('resolver parity with the pre-resolver settings', () => {
  it('reads every session alone the same', () => {
    let cases = 0;
    for (const s of SESSIONS) {
      expect(effectiveSessionSettings(session(s), null, BASELINE_DERIVE), s).toEqual(
        legacyEffective(oracleSession(session(s))),
      );
      cases++;
    }
    expect(cases).toBe(SESSIONS.length);
  });

  it('reads every session and device the same, effective and projected', () => {
    let cases = 0;
    let locked = 0;
    for (const s of SESSIONS)
      for (const d of devices) {
        const label = `${s} + ${d.overrides}`;
        const before = legacyEffective(oracleSession(session(s)), oracleDevice(d));
        expect(effectiveSessionSettings(session(s), d, BASELINE_DERIVE), label).toEqual(before);
        if (before === null) locked++;
        for (const restricted of [true, false])
          expect(
            projectedDeviceSettings(session(s), d, scope(restricted), BASELINE_DERIVE),
            label,
          ).toEqual(legacyProjected(oracleSession(session(s)), oracleDevice(d), scope(restricted)));
        cases++;
      }
    expect(cases).toBe(SESSIONS.length * devices.length);
    // Both postures are covered: resolved settings and the locked fallback.
    expect(locked).toBeGreaterThan(0);
    expect(locked).toBeLessThan(cases);
  });

  it('reads every device role the same as before, and the same across roles', () => {
    let cases = 0;
    for (const s of SESSIONS.slice(0, PRESETS.length + 2))
      for (const o of overrideCases) {
        const overrides = typeof o === 'string' ? o : JSON.stringify(o);
        const results = ROWS.map((row) => {
          const d = { ...row, overrides, settings: DEVICE_SETTINGS[0] } as ScanningDeviceRow;
          const now = projectedDeviceSettings(session(s), d, scope(false), BASELINE_DERIVE);
          expect(now, `${row.device_role} ${s} + ${overrides}`).toEqual(
            legacyProjected(oracleSession(session(s)), oracleDevice(d), scope(false)),
          );
          cases++;
          return now;
        });
        // Neither read looks at the role or the bound staff member: one answer for every row.
        for (const r of results) expect(r).toEqual(results[0]);
      }
    expect(cases).toBe((PRESETS.length + 2) * overrideCases.length * ROWS.length);
  });

  it('no longer locks on a stored `auto` itself (M5, intended); a required field never stored still locks (unreadable cases)', () => {
    for (const blob of autoBlobs) expect(legacyEffective(session(JSON.stringify(blob)))).toBeNull();
    for (const blob of readsWithAuto) {
      const read = effectiveSessionSettings(session(JSON.stringify(blob)), null, BASELINE_DERIVE);
      expect(read).toEqual(legacyEffective(session(JSON.stringify(base))));
    }
    for (const blob of requiredWithAuto)
      expect(
        effectiveSessionSettings(session(JSON.stringify(blob)), null, BASELINE_DERIVE),
      ).not.toBeNull();
    const d = { ...ROWS[0], overrides: '{"showPhoto":"auto"}', settings: DEVICE_SETTINGS[0] };
    expect(legacyEffective(session(JSON.stringify(base)), d as ScanningDeviceRow)).toBeNull();
    expect(
      effectiveSessionSettings(
        session(JSON.stringify(base)),
        d as ScanningDeviceRow,
        BASELINE_DERIVE,
      ),
    ).not.toBeNull();
  });

  it('covers every preset and arrangement', () => {
    expect(PRESETS.length).toBeGreaterThan(5);
    for (const key of ARRANGEMENT_KEYS)
      expect(devices.some((d) => d.overrides.includes(`"${key}"`))).toBe(true);
  });
});

describe('deliberate differences once derivation is live (P1-e)', () => {
  const staffed: DeriveContext = {
    derived: deriveAll({
      ...BASELINE_INPUT,
      plan: { ...BASELINE_INPUT.plan, staff: true },
      door: { ...BASELINE_INPUT.door, staffWithPins: 2 },
    }),
    facts: { boundManager: false },
  };
  const { staffSignIn: _unset, ...sparse } = DEFAULT_SETTINGS;
  const read = (blob: object, derive: DeriveContext) =>
    effectiveSessionSettings(session(JSON.stringify({ ...sparse, ...blob })), null, derive);

  it('turns sign-in on for a door with staff that sets none (derived)', () => {
    expect(read({ staffSignIn: 'auto' }, BASELINE_DERIVE)?.staffSignIn).toBe(false);
    expect(read({ staffSignIn: 'auto' }, staffed)?.staffSignIn).toBe(true);
  });

  it('keeps sign-in on over a stored false while staff exist: only the org loosens it (D13)', () => {
    expect(read({ staffSignIn: false }, staffed)?.staffSignIn).toBe(true);
  });

  it("reads a stored 'auto' as unset instead of locking the door", () => {
    expect(read({ staffSignIn: 'auto' }, staffed)).toMatchObject({
      staffSignIn: true,
    });
  });

  it("a manager's own device skips sign-in unless the org forces it", () => {
    const bound: DeriveContext = { ...staffed, facts: { boundManager: true } };
    expect(read({ staffSignIn: 'auto' }, bound)?.staffSignIn).toBe(false);
  });
});
