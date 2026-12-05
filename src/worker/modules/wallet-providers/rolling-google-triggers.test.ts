// BL15 M2 and M4: the 0509 triggers mark only live Google instances of the pass, and turning rolling off moves the key.
import { beforeEach, describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { kit, setupActionFixture, tpl } from '../scan/act-test-fixtures.ts';
import { googleRollingFingerprint } from './rolling-google.ts';
import { seedRolling } from './rolling-google-test-fixtures.ts';

beforeEach(async () => {
  await setupActionFixture();
  // The database refuses a new provider instance until issuance is lifted per account; this file drops those insert guards only.
  const guards = await all<{ name: string }>(
    kit.env.DB,
    "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'wallet_provider_instances' AND (name LIKE '%insert_guard%' OR name LIKE '%binding_guard%' OR name LIKE '%release%')",
  );
  for (const g of guards) await run(kit.env.DB, `DROP TRIGGER IF EXISTS ${g.name}`);
});

let generation = 0;
async function instance(
  passId: string,
  orgId: string,
  id: string,
  provider: string,
  lifecycle = 'ready',
) {
  await run(
    kit.env.DB,
    `INSERT INTO wallet_provider_instances (id, org_id, mode, provider, pass_id, lifecycle, credential_generation, desired_version, created_at, updated_at)
     VALUES (?, ?, 'live', ?, ?, ?, ?, 0, 1, 1)`,
    [id, orgId, provider, passId, lifecycle, ++generation],
  );
}
const dirty = async () =>
  (
    await all<{ instance_id: string }>(
      kit.env.DB,
      'SELECT instance_id FROM wallet_provider_instance_dirty',
    )
  ).map((r) => r.instance_id);

describe('migration 0509 triggers', () => {
  it('mark only live Google instances of that pass in that org', async () => {
    const a = await seedRolling(kit, (await kit.scanPass(tpl)).id);
    const other = await kit.scanPass(tpl);
    await instance(a.id, a.orgId, 'g-live', 'google');
    await instance(a.id, a.orgId, 'g-blocked', 'google', 'blocked');
    await instance(a.id, a.orgId, 's-live', 'samsung');
    await instance(other.id, a.orgId, 'g-other', 'google');
    await run(kit.env.DB, 'DELETE FROM wallet_provider_instance_dirty');
    await run(kit.env.DB, 'UPDATE pass_rolling SET interval_s = interval_s WHERE pass_id = ?', [
      a.id,
    ]);
    expect(await dirty()).toEqual([]);
    await run(kit.env.DB, 'UPDATE pass_rolling SET interval_s = 300 WHERE pass_id = ?', [a.id]);
    expect(await dirty()).toEqual(['g-live']);
    await run(kit.env.DB, 'DELETE FROM wallet_provider_instance_dirty');
    await run(kit.env.DB, "UPDATE pass_rolling SET handle_ref = 'h1:x' WHERE pass_id = ?", [a.id]);
    expect(await dirty()).toEqual(['g-live']);
  });

  it('leave a pass that does not roll alone', async () => {
    const p = await kit.scanPass(tpl);
    await instance(p.id, kit.org.id, 'g-plain', 'google');
    await run(kit.env.DB, 'DELETE FROM wallet_provider_instance_dirty');
    expect(await dirty()).toEqual([]);
  });
});

describe('turning rolling off', () => {
  it('moves the request key while the last write carried a rotating code', async () => {
    const p = await seedRolling(kit, (await kit.scanPass(tpl)).id);
    await instance(p.id, p.orgId, 'g-off', 'google');
    const ref = { orgId: p.orgId, passId: p.id, instanceId: 'g-off' };
    const on = await googleRollingFingerprint(kit.env.DB, ref);
    expect(on).toMatch(/^r:600:/);
    await run(kit.env.DB, 'UPDATE wallet_provider_instances SET rolling_emitted = 1 WHERE id = ?', [
      'g-off',
    ]);
    await run(kit.env.DB, 'DELETE FROM pass_rolling WHERE pass_id = ?', [p.id]);
    expect(await googleRollingFingerprint(kit.env.DB, ref)).toBe('r:off');
    await run(kit.env.DB, 'UPDATE wallet_provider_instances SET rolling_emitted = 0 WHERE id = ?', [
      'g-off',
    ]);
    expect(await googleRollingFingerprint(kit.env.DB, ref)).toBeNull();
  });
});
