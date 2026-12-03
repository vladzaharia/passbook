import { beforeAll, describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { placeHold } from './holds.ts';
import { DAY } from './policy.ts';
import { type RetentionKit, retentionKit } from './retention-test-fixtures.ts';
import { sweepClass } from './sweep.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
});
const db = () => rk.kit.env.DB;
const now = () => rk.kit.clock.now();

async function gate(orgId: string, passId: string, age: number, state: string, action: string) {
  const at = now() - age * DAY;
  await run(
    db(),
    `INSERT INTO scan_gates (pass_id, action_id, scope, org_id, mode, template_id, kind, state, count, first_at, last_at, last_scan_id)
     VALUES (?, ?, '', ?, 'live', 't', 'check_in', ?, 1, ?, ?, 'x')`,
    [passId, action, orgId, state, at, at],
  );
}
async function presence(orgId: string, passId: string, age: number) {
  const at = now() - age * DAY;
  await run(
    db(),
    `INSERT INTO scan_presence (pass_id, org_id, scope, state, first_at, last_entry_at, last_scan_id, mode)
     VALUES (?, ?, '', 'in', ?, ?, 'x', 'live')`,
    [passId, orgId, at, at],
  );
}
const count = async (table: string, passId: string) =>
  (await all(db(), `SELECT 1 FROM ${table} WHERE pass_id = ?`, [passId])).length;

describe('scan attendance retention', () => {
  it('old gates and presence leave with the scans window; used gates, fresh rows and held passes stay', async () => {
    const o = await rk.org();
    const [oldP, freshP, heldP] = [
      await rk.kit.pass({ orgId: o.orgId }),
      await rk.kit.pass({ orgId: o.orgId }),
      await rk.kit.pass({ orgId: o.orgId }),
    ];
    await gate(o.orgId, oldP.id, 4000, 'in', 'a');
    await gate(o.orgId, oldP.id, 4000, 'used', 'b');
    await gate(o.orgId, freshP.id, 1, 'in', 'a');
    await gate(o.orgId, heldP.id, 4000, 'in', 'a');
    await presence(o.orgId, oldP.id, 4000);
    await presence(o.orgId, freshP.id, 1);
    await presence(o.orgId, heldP.id, 4000);
    await placeHold(
      rk.kit.ctx,
      o.orgId,
      { passId: heldP.id, reason: 'case' },
      { kind: 'platform', admin: await rk.platform() },
    );
    for (const table of ['scan_gates', 'scan_presence'] as const) {
      await sweepClass(rk.kit.ctx, 'scans', undefined, table);
      // Idempotent: a second run removes nothing more.
      await sweepClass(rk.kit.ctx, 'scans', undefined, table);
    }
    expect(await count('scan_gates', oldP.id)).toBe(1);
    expect(await count('scan_presence', oldP.id)).toBe(0);
    expect(await count('scan_gates', freshP.id)).toBe(1);
    expect(await count('scan_presence', freshP.id)).toBe(1);
    expect(await count('scan_gates', heldP.id)).toBe(1);
    expect(await count('scan_presence', heldP.id)).toBe(1);
  });
});
