import { describe, expect, it, vi } from 'vitest';
import { auditsOf, boundKiosk, giveRefusal, menuKit, send } from './staff-menu-test-fixtures.ts';

const separate = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../audit/service.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../audit/service.ts')>();
  return {
    ...real,
    recordAudit: (...args: Parameters<typeof real.recordAudit>) => {
      if (args[1].action === 'scan.kiosk.admit') separate.calls++;
      return real.recordAudit(...args);
    },
  };
});

const m = menuKit();

describe('Admit anyway audit', () => {
  it('commits with the scan: one row, no separate write after it', async () => {
    const { staff, k } = await boundKiosk(m(), 'desk');
    await giveRefusal(m(), k);
    separate.calls = 0;
    const res = await send(m(), 'POST', '/kiosk/staff/admit', k.headers, { lastRefusal: true });
    expect(res.status).toBe(200);
    const rows = await auditsOf(m(), 'scan.kiosk.admit');
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.detail ?? '{}')).toMatchObject({
      scannerId: k.id,
      staffId: staff.id,
      via: 'last_refusal',
      passes: 1,
      admitted: 1,
    });
    expect(separate.calls).toBe(0);
  });
});
