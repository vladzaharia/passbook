import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeIdp, installFakeIdp } from '../../../../test/helpers/fake-idp.ts';
import { fixtures, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { all, first as firstRow, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { signInOidc } from '../auth/oidc-sign-in.ts';
import { setOidcTrust } from '../auth/oidc-trust-test-fixtures.ts';
import { grantPlatformAdmin, harness, type TestHarness } from '../auth/test-support.ts';
import { liveGrantOf } from '../idp/repo-role-grants.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
  installFakeIdp(h.env, createFakeIdp());
  await setOidcTrust(h.env.DB, true);
});
afterEach(async () => {
  h.restore();
  await setOidcTrust(h.env.DB, null);
});

describe('disabling a former platform admin', () => {
  it('ends the grant, and enabling again does not make them admin at sign-in', async () => {
    const f = () => fixtures(h.env, h.clock);
    const keeper = await makeUser(f());
    await grantPlatformAdmin(h.env.DB, keeper.id);
    const caller = await makeSession(f(), {
      userId: (await makeUser(f())).id,
      roles: ['admin', 'user'],
    });
    const sub = `sub-${f().ids.id()}`;
    const claims = {
      sub,
      email: `${sub}@example.test`,
      name: 'Former',
      groups: ['wallet_admins', 'wallet_users'],
      emailVerified: true,
    };
    const sign = { ipPrefix: null, userAgent: null, bindingHash: 'b'.repeat(64) };
    const ctx = createServiceContext(h.env, { clock: h.clock });
    const first = await signInOidc(ctx, claims, sign);
    await grantPlatformAdmin(h.env.DB, first.userId);
    const set = (status: string) =>
      h.call(`/api/v1/users/${first.userId}`, {
        method: 'PATCH',
        headers: caller.headers,
        json: { status },
      });
    await run(h.env.DB, 'DELETE FROM idp_dirty');
    expect((await set('disabled')).status).toBe(200);
    expect(
      await firstRow(h.env.DB, 'SELECT subject FROM idp_dirty WHERE subject = ?', [sub]),
    ).not.toBeNull();
    expect(await liveGrantOf(h.env.DB, first.userId, 'platform_admin')).toBeNull();
    expect((await set('active')).status).toBe(200);
    const again = await signInOidc(ctx, claims, sign);
    expect(again.roles).not.toContain('admin');
    const live = await all<{ user_id: string }>(
      h.env.DB,
      "SELECT user_id FROM platform_role_grants WHERE role = 'platform_admin' AND revoked_at IS NULL AND user_id = ?",
      [first.userId],
    );
    expect(live).toEqual([]);
  });
});
