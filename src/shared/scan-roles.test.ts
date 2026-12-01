import { describe, expect, it } from 'vitest';
import {
  columnsOf,
  DEVICE_TYPES,
  isCustomerRole,
  isDeviceType,
  isKioskRole,
  isMonitorRole,
  isScreenRole,
  isStaffDeviceRole,
  typeOf,
} from './scan-roles.ts';

const ROLES = ['scan', 'customer', 'monitor', 'kiosk'];
const JUNK = [null, undefined, '', 'Scan', 'admin', 'device', 'kiosk ', 0, {}];

const PREDICATES: Record<string, [(role: unknown) => boolean, string[]]> = {
  isStaffDeviceRole: [isStaffDeviceRole, ['scan']],
  isScreenRole: [isScreenRole, ['customer', 'monitor']],
  isKioskRole: [isKioskRole, ['kiosk']],
  isCustomerRole: [isCustomerRole, ['customer']],
  isMonitorRole: [isMonitorRole, ['monitor']],
};

describe('scan roles', () => {
  it('puts each role in exactly one of staff, screen and kiosk', () => {
    expect(
      ROLES.map(
        (r) => [isStaffDeviceRole(r), isScreenRole(r), isKioskRole(r)].filter(Boolean).length,
      ),
    ).toEqual([1, 1, 1, 1]);
  });

  for (const [name, [predicate, own]] of Object.entries(PREDICATES))
    describe(name, () => {
      it('is true only for its own roles', () => {
        for (const r of ROLES) expect(predicate(r)).toBe(own.includes(r));
      });
      it('fails closed for a missing or unknown role', () => {
        for (const r of JUNK) expect(predicate(r)).toBe(false);
      });
    });

  it('keeps a kiosk out of every staff and screen predicate', () => {
    for (const p of [isStaffDeviceRole, isScreenRole, isCustomerRole, isMonitorRole])
      expect(p('kiosk')).toBe(false);
  });
});

const SURFACES = ['auto', 'phone', 'operator', 'desk', 'customer'];

describe('device types', () => {
  it('reads back every type it writes', () => {
    for (const t of DEVICE_TYPES) {
      const { deviceRole, surface } = columnsOf(t);
      expect(typeOf(deviceRole, surface)).toBe(t);
    }
  });

  it('writes a role its predicates know and never auto', () => {
    for (const t of DEVICE_TYPES) {
      const { deviceRole, surface } = columnsOf(t);
      expect(ROLES).toContain(deviceRole);
      expect(surface).not.toBe('auto');
    }
  });

  it('maps every stored role and layout to a type', () => {
    const table = Object.fromEntries(
      ROLES.map((r) => [r, Object.fromEntries(SURFACES.map((s) => [s, typeOf(r, s)]))]),
    );
    expect(table).toEqual({
      scan: {
        auto: 'scanner',
        phone: 'scanner',
        operator: 'operator',
        desk: 'scanner',
        customer: 'scanner',
      },
      customer: Object.fromEntries(SURFACES.map((s) => [s, 'customer'])),
      monitor: Object.fromEntries(SURFACES.map((s) => [s, 'monitor'])),
      kiosk: Object.fromEntries(SURFACES.map((s) => [s, 'kiosk'])),
    });
  });

  it('round-trips Kiosk through phone and reads existing kiosk/auto rows as Kiosk', () => {
    expect(columnsOf('kiosk')).toEqual({ deviceRole: 'kiosk', surface: 'phone' });
    expect(typeOf('kiosk', 'phone')).toBe('kiosk');
    expect(typeOf('kiosk', 'auto')).toBe('kiosk');
  });

  it('keeps trust in the role: Scanner and Operator are both Staff, a Kiosk never is', () => {
    expect(isStaffDeviceRole(columnsOf('scanner').deviceRole)).toBe(true);
    expect(isStaffDeviceRole(columnsOf('operator').deviceRole)).toBe(true);
    for (const t of ['customer', 'kiosk', 'monitor'] as const)
      expect(isStaffDeviceRole(columnsOf(t).deviceRole)).toBe(false);
  });

  it('fails closed for an unknown role or layout', () => {
    for (const r of JUNK) expect(typeOf(r, 'operator')).toBeNull();
    for (const s of JUNK) expect(typeOf('scan', s)).toBe('scanner');
  });

  it('knows its own names only', () => {
    for (const t of DEVICE_TYPES) expect(isDeviceType(t)).toBe(true);
    for (const v of [...JUNK, 'scan', 'Kiosk', 'desk']) expect(isDeviceType(v)).toBe(false);
  });
});
