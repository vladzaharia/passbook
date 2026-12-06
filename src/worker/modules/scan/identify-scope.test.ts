import { describe, expect, it } from 'vitest';
import { type IdentifyActor, mayIdentify } from './identify-scope.ts';

type Over = {
  principal?: 'scanner' | 'admin';
  deviceRole?: string;
  revokedAt?: number | null;
  staff?: { role: 'door' | 'desk' | 'manager'; identify: boolean } | null;
  identify?: 'off' | 'allowed' | 'default';
  staffSignIn?: boolean;
  session?: 'active' | 'paused' | 'ended';
};

function actor(o: Over = {}): IdentifyActor {
  return {
    principal: o.principal ?? 'scanner',
    settings: {
      identify: o.identify ?? 'off',
      staffSignIn: o.staffSignIn ?? true,
      roleWithoutSignIn: 'door',
    },
    staff: o.staff === undefined ? null : o.staff,
    scanner: { deviceRole: o.deviceRole ?? 'scan', revokedAt: o.revokedAt ?? null },
    scanningSession: o.session ? { id: 's', status: o.session, updatedAt: 1 } : undefined,
  } as unknown as IdentifyActor;
}

describe('mayIdentify', () => {
  it('lets an admin through, with or without a device', () => {
    expect(mayIdentify(actor({ principal: 'admin' }))).toBe(true);
    expect(mayIdentify({ ...actor({ principal: 'admin' }), scanner: null })).toBe(true);
  });

  it('lets a manager through', () => {
    expect(mayIdentify(actor({ staff: { role: 'manager', identify: false } }))).toBe(true);
  });

  it('follows the staff flag for door and desk staff', () => {
    expect(mayIdentify(actor({ staff: { role: 'door', identify: true } }))).toBe(true);
    expect(mayIdentify(actor({ staff: { role: 'desk', identify: true } }))).toBe(true);
    expect(mayIdentify(actor({ staff: { role: 'door', identify: false } }))).toBe(false);
    expect(mayIdentify(actor({ staff: null }))).toBe(false);
  });

  it('follows the device setting', () => {
    expect(mayIdentify(actor({ identify: 'allowed' }))).toBe(true);
    expect(mayIdentify(actor({ identify: 'default' }))).toBe(true);
    expect(mayIdentify(actor({ identify: 'off' }))).toBe(false);
  });

  it('refuses a revoked device, whatever the grant', () => {
    expect(mayIdentify(actor({ revokedAt: 5, identify: 'allowed' }))).toBe(false);
    expect(mayIdentify(actor({ revokedAt: 5, staff: { role: 'manager', identify: true } }))).toBe(
      false,
    );
  });

  it('refuses a paused or ended session, allows an active one', () => {
    expect(mayIdentify(actor({ session: 'paused', identify: 'allowed' }))).toBe(false);
    expect(mayIdentify(actor({ session: 'ended', identify: 'allowed' }))).toBe(false);
    expect(mayIdentify(actor({ session: 'active', identify: 'allowed' }))).toBe(true);
  });

  it('refuses the non-staff device roles and a missing device', () => {
    for (const deviceRole of ['kiosk', 'customer', 'monitor'])
      expect(mayIdentify(actor({ deviceRole, identify: 'allowed' }))).toBe(false);
    expect(mayIdentify({ ...actor({ identify: 'allowed' }), scanner: null })).toBe(false);
  });
});
