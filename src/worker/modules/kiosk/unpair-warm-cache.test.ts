import { describe, expect, it } from 'vitest';
import { guardCacheSize, resetGuardCache } from '../scan/guard-cache.ts';
import { boundKiosk, menuKit, send } from './staff-menu-test-fixtures.ts';

const m = menuKit();

describe('Unpair on a warm guard cache', () => {
  it('the next request is a 401 that says unpaired', async () => {
    resetGuardCache();
    const { staff, k } = await boundKiosk(m(), 'manager');
    expect((await send(m(), 'GET', '/kiosk/config', k.headers)).status).toBe(200);
    expect(guardCacheSize()).toBeGreaterThan(0);
    const out = await send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: staff.pin });
    expect(out.status).toBe(200);
    const next = await send(m(), 'GET', '/kiosk/config', k.headers);
    expect(next.status).toBe(401);
    expect(await next.json()).toMatchObject({
      code: 'SCANNER_REVOKED',
      reason: 'unpaired',
      deviceId: k.id,
      orgId: m().kit.org.id,
    });
  });
});
