import { describe, expect, it } from 'vitest';
import {
  isCustomerRole,
  isKioskRole,
  isMonitorRole,
  isScreenRole,
  isStaffDeviceRole,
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
