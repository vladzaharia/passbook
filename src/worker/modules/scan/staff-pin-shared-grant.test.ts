import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { getScanner } from './repo-device.ts';
import { pinTag } from './staff-pin-hash.ts';
import { afterVerifiedPin } from './staff-pin-tag.ts';
import { staffSessionFixture } from './staff-session-test-fixtures.ts';

const fixture = staffSessionFixture();
beforeAll(fixture.setup);

describe('the shared-PIN flag', () => {
  it('writes no flag and no audit when the device was revoked meanwhile', async () => {
    const { kit } = fixture;
    const pin = '555987';
    const a = await makeScanStaff(kit.fx, { orgId: kit.org.id, pin });
    const b = await makeScanStaff(kit.fx, { orgId: kit.org.id, pin });
    const tag = await pinTag(kit.env, kit.org.id, pin);
    await run(kit.env.DB, 'UPDATE scan_staff SET pin_tag = ? WHERE id = ?', [tag, b.id]);
    const device = await kit.scanner({
      templateIds: [fixture.deskTemplate],
      settings: { staffSignIn: true },
    });
    const row = await getScanner(kit.env.DB, device.id);
    if (!row) throw new Error('Missing scanner fixture.');
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = 1 WHERE id = ?', [device.id]);
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    await expect(afterVerifiedPin(ctx, row, a.id, pin)).rejects.toBeDefined();
    const flags = await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM scan_staff WHERE id IN (?, ?) AND pin_reset_required = 1',
      [a.id, b.id],
    );
    expect(flags?.n).toBe(0);
    const audited = await first<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'scan_staff.pin_shared' AND actor_id = ?",
      [device.id],
    );
    expect(audited?.n).toBe(0);
  });
});
