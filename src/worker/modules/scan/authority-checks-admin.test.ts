import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeScanner } from '../../../../test/helpers/index.ts';
import { grant } from '../../platform/authority.ts';
import { Binds } from '../../platform/authority-principal.ts';
import type { AppBindings } from '../../platform/context.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { rolesGranting } from '../../platform/org-role-grants.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { scanActorChecks, scanCapabilityChecks, scanPrincipal } from './authority-checks.ts';
import { createGuardHarness, get } from './guard-test-fixtures.ts';

const harness = createGuardHarness();

describe('admin scan principal', () => {
  let app: Hono<AppBindings>;
  let env: AppEnv;
  beforeEach(async () => {
    ({ app, env } = await harness.build());
  });

  /** An admin scan write: the guard captures the actor, the grant commits later. */
  async function capturedWrite() {
    const { orgId, clock, fake, f } = harness;
    const scanner = await makeScanner(f, { orgId });
    const captured = await get(app, env, `/capture-read?orgId=${orgId}&timeZone=UTC`, fake.admin());
    expect(captured.status).toBe(200);
    const actor = harness.capturedActor;
    if (actor?.principal !== 'admin') throw new Error('No admin actor captured.');
    const g = grant(createServiceContext(env, { clock }), {
      purpose: 'org_mode.scan.checkin',
      principal: scanPrincipal(actor),
      checks: scanActorChecks(actor, { now: clock.now() }),
    });
    g.update('scanners', { set: { last_seen_at: clock.now() }, where: { id: scanner.id } });
    return () => g.commit();
  }

  it('commits when the org access is unchanged (control)', async () => {
    const commit = await capturedWrite();
    await commit();
  });

  it('refuses with 403 ORG_ACCESS_CHANGED after a suspend and reactivate since capture', async () => {
    const commit = await capturedWrite();
    for (const status of ['suspended', 'active'])
      await run(env.DB, 'UPDATE orgs SET status=? WHERE id=?', [status, harness.orgId]);
    await expect(commit()).rejects.toMatchObject({ status: 403, code: 'ORG_ACCESS_CHANGED' });
  });

  /** The roles one capability check binds: the membership's roles must meet these. */
  function boundRoles(required?: 'scanning:manage') {
    const actor = harness.capturedActor;
    if (!actor) throw new Error('No actor captured.');
    const checks = scanCapabilityChecks(actor, required);
    expect(checks).toHaveLength(1);
    const b = new Binds();
    checks[0]?.ok(b, undefined as never);
    return JSON.parse(String(b.params[1]));
  }

  it('pins the capability an operation names over the one the guard admitted', async () => {
    const res = await get(
      app,
      env,
      `/capture-read?orgId=${harness.orgId}&timeZone=UTC`,
      harness.fake.admin(),
    );
    expect(res.status).toBe(200);
    expect(boundRoles()).toEqual(rolesGranting('scanning:read'));
    expect(boundRoles('scanning:manage')).toEqual(rolesGranting('scanning:manage'));
    expect(rolesGranting('scanning:manage')).not.toEqual(rolesGranting('scanning:read'));
  });
});
