import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeScanner } from '../../../../test/helpers/index.ts';
import { grant } from '../../platform/authority.ts';
import type { AppBindings } from '../../platform/context.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { scanActorChecks, scanPrincipal } from './authority-checks.ts';
import { createGuardHarness, get } from './guard-test-fixtures.ts';

const harness = createGuardHarness();

describe('the actor check names the actor row org', () => {
  let app: Hono<AppBindings>;
  let env: AppEnv;
  beforeEach(async () => {
    ({ app, env } = await harness.build());
  });

  async function write(orgOf: (orgId: string) => string) {
    const { orgId, clock, fake, f } = harness;
    const scanner = await makeScanner(f, { orgId });
    const captured = await get(app, env, `/capture-read?orgId=${orgId}&timeZone=UTC`, fake.admin());
    expect(captured.status).toBe(200);
    const actor = harness.capturedActor;
    if (actor?.principal !== 'admin') throw new Error('No admin actor captured.');
    const principal = scanPrincipal(actor);
    actor.orgId = orgOf(orgId);
    const g = grant(createServiceContext(env, { clock }), {
      purpose: 'org_mode.scan.checkin',
      principal,
      checks: scanActorChecks(actor, { now: clock.now() }),
    });
    g.update('scanners', { set: { last_seen_at: clock.now() }, where: { id: scanner.id } });
    return () => g.commit();
  }

  it('commits when the actor names its own org (control)', async () => {
    await (await write((o) => o))();
  });

  it('refuses an actor naming another org', async () => {
    const commit = await write(() => 'another-org');
    await expect(commit()).rejects.toMatchObject({ code: 'ACTOR_CHANGED' });
  });
});
