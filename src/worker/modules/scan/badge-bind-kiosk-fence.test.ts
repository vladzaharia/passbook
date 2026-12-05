import { beforeAll, describe, expect, it } from 'vitest';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import { run } from '../../platform/db.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';
import { badgeBindGrant } from './repo-device-badge-bind.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});

describe('the badge bind fence', () => {
  const bind = async (role: string) => {
    const d = await f.device();
    const p = await f.person();
    const resolved = await f.resolve(p.read, {}, { ...f.ON, configRevision: await f.revision() });
    if (!resolved.ok) throw new Error(`Expected a badge, got ${resolved.cause}.`);
    await run(f.db, 'UPDATE scanners SET device_role = ? WHERE id = ?', [role, d.id]);
    const done = badgeBindGrant({ ...f.kit.ctx, clock: f.kit.clock }, await f.scannerRow(d), {
      commit: resolved.commit,
      level: 'medium',
      via: { factor: 'static', pin: null },
      rehash: null,
    });
    return { d, run: () => grantedBatchWith(f.db, [done.g], []) };
  };

  it('refuses a customer-screen row in SQL, with the service refusal bypassed', async () => {
    const { d, run: go } = await bind('customer');
    await expect(go()).rejects.toMatchObject({ code: 'SCAN_STAFF_CHANGED' });
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it.each(['scan', 'kiosk'])('binds the same commit on a %s-role row', async (role) => {
    const { d, run: go } = await bind(role);
    await go();
    expect((await f.bound(d)).staff_id).not.toBeNull();
  });
});
