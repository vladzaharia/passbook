import { describe, expect, it } from 'vitest';
import { KioskStaffSessionSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import { boundKiosk, menuKit, send } from './staff-menu-test-fixtures.ts';

const m = menuKit();
const CAPS = {
  width: 390,
  height: 800,
  touch: true,
  camera: 'available',
  keyboard: true,
  nativeBarcode: false,
  surfaces: ['phone'],
  preferred: 'phone',
};

describe('the kiosk staff projection', () => {
  it('sign-in answers name, role and expiry only', async () => {
    const staff = await m().kit.staff('desk', 'Dana Door');
    const k = await pairKiosk(m().kit, m().templateId, {}, { settings: { staffSignIn: true } });
    const res = await send(m(), 'POST', '/staff', k.headers, { pin: staff.pin });
    expect(res.status).toBe(200);
    const body = KioskStaffSessionSchema.parse(await res.json());
    expect(body.staff).toEqual({ name: 'Dana Door', role: 'desk' });
    expect(body.expiresAt).toBeGreaterThan(m().kit.clock.now());
    expect(Object.keys(body).sort()).toEqual(['expiresAt', 'staff']);
  });

  it('sign-out and the device report answer the same shape with nobody in', async () => {
    const { k } = await boundKiosk(m(), 'desk');
    const out = await send(m(), 'DELETE', '/staff', k.headers);
    expect(KioskStaffSessionSchema.parse(await out.json())).toEqual({
      staff: null,
      expiresAt: null,
    });
    const dev = await send(m(), 'POST', '/device', k.headers, { capabilities: CAPS });
    expect([dev.status, await dev.clone().json()]).toEqual([200, expect.anything()]);
    expect(KioskStaffSessionSchema.parse(await dev.json())).toEqual({
      staff: null,
      expiresAt: null,
    });
  });

  it('the device report names who is in, without a staff list or workspace', async () => {
    const { k } = await boundKiosk(m(), 'desk');
    const dev = await send(m(), 'POST', '/device', k.headers, { capabilities: CAPS });
    expect([dev.status, await dev.clone().json()]).toEqual([200, expect.anything()]);
    const body = KioskStaffSessionSchema.parse(await dev.json());
    expect(body.staff?.role).toBe('desk');
    expect(JSON.stringify(body)).not.toMatch(/roster|workspace|staffId|csrf/i);
  });

  it('leaves a non-kiosk device on the full session', async () => {
    const staff = await m().kit.staff('desk');
    const scan = await m().kit.scanner({ settings: { staffSignIn: true } });
    const res = await send(m(), 'POST', '/staff', scan.headers, {
      staffId: staff.id,
      pin: staff.pin,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body)).toContain('staff');
    expect(Object.keys(body).length).toBeGreaterThan(2);
  });
});
