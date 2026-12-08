import { describe, expect, it } from 'vitest';
import { acceptedCodesFor } from './accepted-codes.ts';
import type { Derived } from './scan-derive-types.ts';
import { type FieldKey, SCAN_FIELDS } from './scan-field-orders.ts';
import {
  emptyIntersections,
  ORG_PATHS,
  readPath,
  resolve,
  STORED_ONLY,
  withoutAuto,
} from './scan-resolve.ts';
import { SCAN_SETTINGS_GROUPS } from './scan-settings-groups.ts';

const derived = (over: Partial<Record<string, Derived>>) => ({ ...STORED_ONLY, ...over });

describe('resolve', () => {
  it('lets the most specific level win a preference, and names its source', () => {
    const r = resolve({ org: { flow: 'auto' }, session: { flow: 'choose' } }, STORED_ONLY);
    expect(r.flow).toEqual({ value: 'choose', source: 'session' });
    // `flow: auto` is a value, not "derive here".
    const d = resolve({ session: { flow: 'choose' }, device: { flow: 'auto' } }, STORED_ONLY);
    expect(d.flow).toEqual({ value: 'auto', source: 'device' });
    expect(readPath({ flow: 'auto' }, 'flow')).toBe('auto');
  });

  it('takes the strictest security value across levels and names the level holding it', () => {
    const r = resolve(
      { org: { letInAgain: 'never' }, session: { letInAgain: 'anyone' } },
      STORED_ONLY,
    );
    expect(r.letInAgain).toEqual({
      value: 'never',
      source: 'org',
      because: 'level.stricter',
      heldBy: 'org',
    });
    const looser = resolve(
      { org: { letInAgain: 'anyone' }, session: { letInAgain: 'manager' } },
      STORED_ONLY,
    );
    expect(looser.letInAgain).toEqual({ value: 'manager', source: 'session' });
  });

  it('reads `auto` as unset and an unset field from the derived value', () => {
    expect(readPath({ reader: 'auto' }, 'reader')).toBeUndefined();
    const r = resolve(
      { session: { reader: 'auto' } },
      derived({ reader: { value: 'barcode', because: 'device.reported', available: true } }),
    );
    expect(r.reader).toEqual({ value: 'barcode', source: 'default', because: 'device.reported' });
  });

  it('holds a field the plan leaves out at the plan', () => {
    const r = resolve(
      {},
      derived({ greenlight: { value: false, because: 'plan.missing', available: false } }),
    );
    expect(r.greenlight).toMatchObject({ value: false, because: 'plan.missing', heldBy: 'plan' });
  });

  it('lets only the org lower a loosenAt floor (D13)', () => {
    const floor = derived({ staffSignIn: { value: true, because: 'staff.pins', available: true } });
    expect(resolve({ session: { staffSignIn: false } }, floor).staffSignIn.value).toBe(true);
    expect(resolve({ org: { staffSignIn: false } }, floor).staffSignIn.value).toBe(false);
    expect(
      resolve({ org: { staffSignIn: false }, session: { staffSignIn: true } }, floor).staffSignIn
        .value,
    ).toBe(true);
  });

  it('intersects accepted codes across levels and the template', () => {
    const r = resolve(
      {
        org: { 'scan.acceptedCodes': ['live', 'typed', 'print'] },
        session: { checkIn: { acceptedCodes: ['live', 'typed'] } },
        template: { acceptedCodes: ['live'] },
      },
      STORED_ONLY,
    );
    expect(r.acceptedCodes).toEqual({
      value: ['live'],
      source: 'session',
      because: 'template.codes',
      heldBy: 'template',
    });
  });

  it('intersects the org with the door (D5), as the live acceptedCodesFor does', () => {
    const org = ['live'] as const;
    const door = ['live', 'typed'] as const;
    const levels = resolve(
      {
        org: { 'scan.acceptedCodes': [...org] },
        session: { checkIn: { acceptedCodes: [...door] } },
      },
      STORED_ONLY,
    );
    expect(levels.acceptedCodes).toMatchObject({ value: ['live'], heldBy: 'org' });
    expect(acceptedCodesFor({ org, scanner: door }).kinds).toEqual(['live']);
    expect(acceptedCodesFor({ org }).kinds).toEqual(['live']);
  });

  it("reads the org's flat scan.* keys (M1)", () => {
    const org = {
      'scan.noteSuggestions': ['VIP'],
      'scan.badges.enabled': true,
      'scan.lookupsPerHour': 50,
      'scan.undoWindowMinutes': 5,
      'scan.acceptedCodes': ['live', 'print'],
      checkIn: { acceptedCodes: ['typed'] },
    };
    const r = resolve({ org }, STORED_ONLY);
    expect(r.noteSuggestions).toEqual({ value: org['scan.noteSuggestions'], source: 'org' });
    expect(r.badgeIn).toEqual({ value: true, source: 'org' });
    expect(r.lookupLimit.value).toBe(50);
    expect(r.undoWindow.value).toBe(5);
    expect(r.acceptedCodes).toEqual({ value: ['live', 'print'], source: 'org' });
    expect(readPath({ scan: { badges: { enabled: true } } }, 'scan.badges.enabled')).toBe(true);
  });

  it("reads the org's scan.resultFrame as the resultFrame field", () => {
    const r = resolve({ org: { 'scan.resultFrame': false } }, STORED_ONLY);
    expect(r.resultFrame).toEqual({ value: false, source: 'org' });
    const door = resolve(
      { org: { 'scan.resultFrame': false }, session: { resultFrame: true } },
      STORED_ONLY,
    );
    expect(door.resultFrame).toEqual({ value: true, source: 'session' });
  });

  it("reads a door's resultFrame null as unset, so the org's value stands", () => {
    const r = resolve(
      {
        org: { 'scan.resultFrame': false },
        session: { resultFrame: null },
        device: { resultFrame: null },
      },
      STORED_ONLY,
    );
    expect(r.resultFrame).toEqual({ value: false, source: 'org' });
    expect(
      resolve({ session: { resultFrame: null } }, STORED_ONLY).resultFrame.value,
    ).toBeUndefined();
  });

  it("maps every group's org key the settings view reads", () => {
    const groups = Object.values(SCAN_SETTINGS_GROUPS).flat();
    for (const g of groups) {
      const org = g.pathsAt?.org;
      if (!org || !(g.key in SCAN_FIELDS)) continue;
      const key = g.key as FieldKey;
      expect(ORG_PATHS[key] ?? SCAN_FIELDS[key].stored[0], key).toBe(org[0]);
    }
  });

  it('surfaces an empty intersection as a readiness code, never as an open door', () => {
    const r = resolve(
      {
        org: { 'scan.acceptedCodes': ['live'], tags: { types: ['standard'] } },
        session: { checkIn: { acceptedCodes: ['typed'] }, tags: { types: ['vip'] } },
      },
      STORED_ONLY,
    );
    expect(r.acceptedCodes).toEqual({ value: [], source: 'session', because: 'accepted.none' });
    expect(emptyIntersections(r)).toEqual(['tagTypes', 'acceptedCodes']);
    const unreadable = resolve({ session: { checkIn: { acceptedCodes: 'live' } } }, STORED_ONLY);
    expect(unreadable.acceptedCodes.value).toEqual([]);
  });

  it('fails a min field closed on an unreadable value', () => {
    const r = resolve(
      {
        org: { tags: { offlineRecordMaxAge: 480 } },
        session: { tags: { offlineRecordMaxAge: 'x' } },
      },
      STORED_ONLY,
    );
    expect(r.tagRecordAge.value).toBe(30);
    const ok = resolve(
      {
        org: { tags: { offlineRecordMaxAge: 120 } },
        session: { tags: { offlineRecordMaxAge: 480 } },
      },
      STORED_ONLY,
    );
    expect(ok.tagRecordAge).toMatchObject({ value: 120, heldBy: 'org' });
  });

  it('ignores a device value on a door-only field and takes the event before the door', () => {
    const r = resolve(
      {
        event: { checkIn: { mode: 'single' } },
        session: { checkIn: { mode: 'daily' } },
        device: { checkIn: { mode: 'unlimited' }, dailyAmount: 3 },
      },
      STORED_ONLY,
    );
    expect(r.admission).toEqual({ value: 'daily', source: 'session' });
    expect(r.dailyAmount.value).toBeUndefined();
    const window = resolve({ event: { checkIn: { validFrom: 1, validUntil: 2 } } }, STORED_ONLY);
    expect(window.validity).toEqual({
      value: { 'checkIn.validFrom': 1, 'checkIn.validUntil': 2 },
      source: 'session',
    });
  });

  it('caps an exposure field at the staff ceiling, never opens it (H1)', () => {
    const r = resolve({ device: { lookup: true }, staffCeiling: { lookup: false } }, STORED_ONLY);
    expect(r.lookup).toEqual({ value: false, source: 'device', heldBy: 'staff' });
    const under = resolve(
      { device: { lookup: false }, staffCeiling: { lookup: false } },
      STORED_ONLY,
    );
    expect(under.lookup).toEqual({ value: false, source: 'device' });
    for (const level of ['session', 'device'] as const) {
      const closed = resolve(
        { [level]: { lookup: false }, staffCeiling: { lookup: true } },
        STORED_ONLY,
      );
      expect(closed.lookup, level).toEqual({ value: false, source: level });
    }
    const identify = resolve(
      { session: { identify: 'off' }, staffCeiling: { identify: 'default' } },
      STORED_ONLY,
    );
    expect(identify.identify.value).toBe('off');
    const capped = resolve(
      { session: { identify: 'default' }, staffCeiling: { identify: 'allowed' } },
      STORED_ONLY,
    );
    expect(capped.identify).toMatchObject({ value: 'allowed', heldBy: 'staff' });
    const audience = resolve(
      { device: { monitorAudience: 'staff' }, staffCeiling: { monitorAudience: 'public' } },
      STORED_ONLY,
    );
    expect(audience.monitorAudience).toMatchObject({ value: 'public', heldBy: 'staff' });
    expect(resolve({ staffCeiling: { lookup: true } }, STORED_ONLY).lookup.value).toBeUndefined();
  });

  it('applies the bound-manager exemption after resolution, unless the org forces sign-in', () => {
    const door = { session: { staffSignIn: true } };
    const exempt = resolve({ ...door, facts: { boundManager: true } }, STORED_ONLY);
    expect(exempt.staffSignIn).toEqual({
      value: false,
      source: 'device',
      because: 'staff.bound_manager',
    });
    expect(resolve(door, STORED_ONLY).staffSignIn.value).toBe(true);
  });

  it('reads whether the org forces sign-in from the org layer, not a caller fact (M3)', () => {
    const forced = resolve(
      { session: { staffSignIn: true }, org: { staffSignIn: true }, facts: { boundManager: true } },
      STORED_ONLY,
    );
    expect(forced.staffSignIn.value).toBe(true);
    const orgOnly = resolve(
      { org: { staffSignIn: true }, facts: { boundManager: true } },
      STORED_ONLY,
    );
    expect(orgOnly.staffSignIn).toMatchObject({ value: true, source: 'org' });
  });

  it('strips a stored `auto` only where the door contract writes it (M5)', () => {
    expect(withoutAuto({ reader: 'auto', lookup: 'auto', flow: 'auto', sound: 'on' })).toEqual({
      flow: 'auto',
      sound: 'on',
    });
  });
});
