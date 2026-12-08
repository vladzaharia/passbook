import { describe, expect, it } from 'vitest';
import type { Derived } from './scan-derive-types.ts';
import { emptyIntersections, readPath, resolve, STORED_ONLY } from './scan-resolve.ts';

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
        org: { checkIn: { acceptedCodes: ['live', 'typed', 'print'] } },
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
    const levels = resolve(
      {
        org: { checkIn: { acceptedCodes: ['live'] } },
        session: { checkIn: { acceptedCodes: ['live', 'typed'] } },
      },
      STORED_ONLY,
    );
    expect(levels.acceptedCodes).toMatchObject({ value: ['live'], heldBy: 'org' });
  });

  it('surfaces an empty intersection as a readiness code, never as an open door', () => {
    const r = resolve(
      {
        org: { checkIn: { acceptedCodes: ['live'] }, tags: { types: ['standard'] } },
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

  it('holds an exposure field at the staff ceiling', () => {
    const r = resolve({ device: { lookup: true }, staffCeiling: { lookup: false } }, STORED_ONLY);
    expect(r.lookup).toEqual({ value: false, source: 'device', heldBy: 'staff' });
    const under = resolve(
      { device: { lookup: false }, staffCeiling: { lookup: false } },
      STORED_ONLY,
    );
    expect(under.lookup).toEqual({ value: false, source: 'device' });
  });

  it('applies the bound-manager exemption after resolution, unless the org forces sign-in', () => {
    const door = { session: { staffSignIn: true } };
    const exempt = resolve({ ...door, facts: { boundManager: true } }, STORED_ONLY);
    expect(exempt.staffSignIn).toEqual({
      value: false,
      source: 'device',
      because: 'staff.bound_manager',
    });
    const forced = resolve(
      { ...door, org: { staffSignIn: true }, facts: { boundManager: true, orgForcesSignIn: true } },
      STORED_ONLY,
    );
    expect(forced.staffSignIn.value).toBe(true);
    expect(resolve(door, STORED_ONLY).staffSignIn.value).toBe(true);
  });
});
