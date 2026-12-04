import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { group, membership, person, rule, standardOrg } from './access-test-fixtures.ts';
import { reconcileIdp } from './jobs.ts';
import { rig } from './sync-test-fixtures.ts';

beforeEach(async () => {
  await run(env.DB, 'DELETE FROM idp_dirty');
});

const endedOf = (id: string) =>
  all<{ ended_at: number | null; ended_by: string | null }>(
    env.DB,
    'SELECT ended_at, ended_by FROM idp_group_rules WHERE id = ?',
    [id],
  );
const auditOf = (key: string) =>
  all(
    env.DB,
    "SELECT 1 FROM audit_log WHERE action = 'idp.group_rule' AND target_id = ? AND actor_type = 'system'",
    [key],
  );

async function adopted(r: Awaited<ReturnType<typeof rig>>, delegable: boolean | null) {
  const org = await standardOrg(r.f);
  const p = await person(r.f);
  await membership(r.f, org.id, p);
  const key = `a${r.f.ids.id().replaceAll('-', '')}`.slice(0, 40);
  await run(
    env.DB,
    "INSERT INTO idp_groups (key, kind, friendly_name, created_at) VALUES (?, 'adopted', 'Staff', ?)",
    [key, r.f.clock.now()],
  );
  if (delegable !== null)
    r.fake.groupStore.set(key, {
      kind: 'adopted',
      name: 'staff',
      friendlyName: 'Staff',
      otherClients: 1,
      delegable,
    });
  const id = await rule(r.f, key, org.id, p.id);
  return { key, id, userId: p.id };
}

describe('reconcile ends rules the binding closed', () => {
  it('on a group no longer delegable', async () => {
    const r = await rig();
    const c = await adopted(r, false);
    await reconcileIdp(r.ctx);
    expect(await endedOf(c.id)).toEqual([{ ended_at: expect.any(Number), ended_by: c.userId }]);
    expect(await auditOf(c.key)).toHaveLength(1);
  });

  it('on an adopted group removed from the binding listing', async () => {
    const r = await rig();
    const c = await adopted(r, null);
    await reconcileIdp(r.ctx);
    expect(await endedOf(c.id)).toEqual([{ ended_at: expect.any(Number), ended_by: c.userId }]);
    expect(await auditOf(c.key)).toHaveLength(1);
  });

  it('leaves a rule on a delegable group and on a custom group', async () => {
    const r = await rig();
    const open = await adopted(r, true);
    const org = await standardOrg(r.f);
    const p = await person(r.f);
    await membership(r.f, org.id, p);
    const key = `k${r.f.ids.id().replaceAll('-', '')}`.slice(0, 40);
    await group(r.f, key);
    const custom = await rule(r.f, key, org.id, p.id);
    await reconcileIdp(r.ctx);
    expect((await endedOf(open.id))[0]?.ended_at).toBeNull();
    expect((await endedOf(custom))[0]?.ended_at).toBeNull();
  });
});
