import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import { requireDecisionPin } from './approval-pin.ts';
import type { ScanActor } from './guard.ts';

beforeAll(setupActionFixture);

const setMode = async (mode: string | null) => {
  await run(kit.env.DB, "DELETE FROM settings WHERE key = 'scan.approvalPin'");
  if (mode)
    await run(
      kit.env.DB,
      "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.approvalPin', ?, ?)",
      [`org:${kit.org.id}`, JSON.stringify(mode), kit.clock.now()],
    );
};

const admin = (authTime: number | null, amr?: string) =>
  ({ principal: 'admin', orgId: kit.org.id, authTime, amr }) as unknown as ScanActor;

describe('an admin joined to a device needs a recent step-up under every mode', () => {
  for (const mode of [null, 'never', 'shared', 'always']) {
    it(`mode ${mode ?? 'default'}: stale or missing is refused, fresh is allowed`, async () => {
      await setMode(mode);
      const now = kit.clock.now();
      const stale = now - (STEP_UP_SECONDS + 5) * 1000;
      for (const t of [stale, null]) {
        await expect(
          requireDecisionPin(kit.ctx, admin(t), 'remote_undo', undefined),
        ).rejects.toMatchObject({
          code: 'STEP_UP_REQUIRED',
        });
      }
      const fresh = await requireDecisionPin(kit.ctx, admin(now - 1000), 'remote_undo', undefined);
      expect(fresh).toMatchObject({ pinEntered: false, stepUp: true });
    });
  }
});

describe('the admin step-up URL comes from the one producer', () => {
  it('asks Polaris ID again, or the token page for a break-glass session', async () => {
    await expect(
      requireDecisionPin(kit.ctx, admin(null, 'oidc'), 'remote_undo', undefined),
    ).rejects.toMatchObject({
      code: 'STEP_UP_REQUIRED',
      signInUrl: '/auth/oidc/start?prompt=login&max_age=0',
    });
    await expect(
      requireDecisionPin(kit.ctx, admin(null, 'breakglass'), 'remote_undo', undefined),
    ).rejects.toMatchObject({ signInUrl: '/auth/breakglass' });
  });
});
