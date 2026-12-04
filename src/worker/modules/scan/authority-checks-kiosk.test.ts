import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeScanner } from '../../../../test/helpers/index.ts';
import type { AppBindings } from '../../platform/context.ts';
import type { AppEnv } from '../../platform/env.ts';
import { scanActorChecks } from './authority-checks.ts';
import { createGuardHarness, get } from './guard-test-fixtures.ts';

const harness = createGuardHarness();

describe('a staff-null kiosk act runs as the guest device (K-D4)', () => {
  let app: Hono<AppBindings>;
  let env: AppEnv;
  beforeEach(async () => {
    ({ app, env } = await harness.build());
  });

  async function kioskActor() {
    const s = await makeScanner(harness.f, { orgId: harness.orgId });
    expect((await get(app, env, '/capture-read', s.headers)).status).toBe(200);
    const actor = harness.capturedActor;
    if (!actor?.scanner || actor.principal !== 'scanner') throw new Error('no scanner actor');
    actor.scanner.deviceRole = 'kiosk';
    actor.staff = null;
    return actor;
  }
  const now = () => harness.clock.now();

  it('takes no role yet, or the configured one', async () => {
    const actor = await kioskActor();
    actor.role = null;
    expect(() => scanActorChecks(actor, { now: now() })).not.toThrow();
    actor.role = actor.settings.roleWithoutSignIn;
    expect(() => scanActorChecks(actor, { now: now() })).not.toThrow();
  });

  it('refuses any other role as a missing capture, not a grant', async () => {
    const actor = await kioskActor();
    actor.role = 'manager';
    expect(() => scanActorChecks(actor, { now: now() })).toThrowError(
      expect.objectContaining({ status: 500, code: 'SCAN_EPOCHS_MISSING' }),
    );
  });
});
