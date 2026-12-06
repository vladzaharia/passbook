import { beforeAll, describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { DAY } from './policy.ts';
import { type RetentionKit, retentionKit } from './retention-test-fixtures.ts';
import { sweepClass } from './sweep.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
});
const db = () => rk.kit.env.DB;

/** An identify row `age` days old. */
async function identify(
  orgId: string,
  passId: string | null,
  age: number,
  mode: 'live' | 'test' = 'live',
) {
  const id = rk.kit.fx.ids.id();
  await run(
    db(),
    `INSERT INTO scan_identifies (id, org_id, mode, actor_key, pass_id, outcome, via, idempotency_key, at)
     VALUES (?, ?, ?, 's:1', ?, 'identified', 'lookup', ?, ?)`,
    [id, orgId, mode, passId, id, rk.kit.clock.now() - age * DAY],
  );
  return id;
}
const present = async (id: string) =>
  (await all(db(), 'SELECT 1 FROM scan_identifies WHERE id = ?', [id])).length === 1;

describe('identify rows', () => {
  it('age with the scans window; newer rows stay', async () => {
    const o = await rk.org();
    const pass = await rk.kit.pass({ orgId: o.orgId });
    const old = await identify(o.orgId, pass.id, 4000);
    const fresh = await identify(o.orgId, pass.id, 1);
    await sweepClass(rk.kit.ctx, 'scans', undefined, 'scan_identifies');
    expect(await present(old)).toBe(false);
    expect(await present(fresh)).toBe(true);
  });

  it('go with their pass (the erasure cascade)', async () => {
    const o = await rk.org();
    const pass = await rk.kit.pass({ orgId: o.orgId });
    const other = await rk.kit.pass({ orgId: o.orgId });
    const mine = await identify(o.orgId, pass.id, 1);
    const kept = await identify(o.orgId, other.id, 1);
    await run(db(), 'DELETE FROM passes WHERE id = ?', [pass.id]);
    expect(await present(mine)).toBe(false);
    expect(await present(kept)).toBe(true);
  });

  it('are refused as Live data in a developer org, and allowed in Test', async () => {
    const orgId = rk.kit.fx.ids.id();
    await run(
      db(),
      "INSERT INTO orgs (id, slug, name, status, kind, created_at, updated_at) VALUES (?, ?, 'Dev', 'active', 'developer', 1, 1)",
      [orgId, orgId],
    );
    await expect(identify(orgId, null, 1, 'live')).rejects.toThrow(/no Live data/);
    const id = await identify(orgId, null, 1, 'test');
    expect(await present(id)).toBe(true);
  });
});

describe('scan_staff.identify', () => {
  it('a change ends the staff bindings by moving auth_epoch; a no-op write does not', async () => {
    const o = await rk.org();
    const id = rk.kit.fx.ids.id();
    await run(
      db(),
      "INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, created_at, updated_at) VALUES (?, ?, 'S', 'door', 'h', 1, 1, 1)",
      [id, o.orgId],
    );
    const epoch = async () =>
      (
        await all<{ auth_epoch: number }>(db(), 'SELECT auth_epoch FROM scan_staff WHERE id = ?', [
          id,
        ])
      )[0]?.auth_epoch ?? -1;
    const before = await epoch();
    await run(db(), 'UPDATE scan_staff SET identify = 0 WHERE id = ?', [id]);
    expect(await epoch()).toBe(before);
    await run(db(), 'UPDATE scan_staff SET identify = 1 WHERE id = ?', [id]);
    expect(await epoch()).toBe(before + 1);
  });
});
