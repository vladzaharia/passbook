import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { resetOidcClientCaches } from './oidc-client.ts';
import { signInOidc } from './oidc-sign-in.ts';
import { setOidcTrust } from './oidc-trust-test-fixtures.ts';
import { harness, ISSUER, type TestHarness } from './test-support.ts';

let h: TestHarness;
let n = 0;
const claims = (groups: string[]) => {
  const id = `${++n}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    sub: `sub-${id}`,
    email: `p${id}@example.test`,
    name: 'Person',
    groups,
    emailVerified: true,
  };
};
const sign = { ipPrefix: null, userAgent: null, bindingHash: 'b'.repeat(64) };
const personalOrgs = (userId?: string) =>
  all<{ id: string; personal_user_id: string }>(
    h.env.DB,
    `SELECT id, personal_user_id FROM orgs WHERE personal_user_id IS NOT NULL
       AND (?1 IS NULL OR personal_user_id = ?1)`,
    [userId ?? null],
  );

beforeEach(async () => {
  await resetOidcClientCaches(ISSUER);
  h = await harness();
  await setOidcTrust(h.env.DB, true);
});
afterEach(async () => {
  h.restore();
  await setOidcTrust(h.env.DB, null);
});

describe('personal group at sign-in', () => {
  it('refuses the group alone and makes no org', async () => {
    const ctx = createServiceContext(h.env, { clock: h.clock });
    const before = (await personalOrgs()).length;
    await expect(signInOidc(ctx, claims(['passbook_personal']), sign)).rejects.toMatchObject({
      code: 'NO_ACCESS',
    });
    expect(await personalOrgs()).toHaveLength(before);
  });

  it('gives a developer with the group the role and exactly their own personal org', async () => {
    const ctx = createServiceContext(h.env, { clock: h.clock });
    const person = claims(['passbook_developers', 'passbook_personal']);
    const holder = await signInOidc(ctx, person, sign);
    expect(holder.roles).toEqual(['user', 'developer', 'personal']);
    expect(await personalOrgs(holder.userId)).toHaveLength(1);
    // A second sign-in finds the org instead of making another.
    await signInOidc(ctx, person, sign);
    expect(await personalOrgs(holder.userId)).toHaveLength(1);
    const other = await signInOidc(ctx, claims(['passbook_developers', 'passbook_personal']), sign);
    expect(await personalOrgs(other.userId)).toHaveLength(1);
    expect(await personalOrgs(holder.userId)).toHaveLength(1);
  });

  it('makes no org without the group, and still makes the admin one', async () => {
    const ctx = createServiceContext(h.env, { clock: h.clock });
    const dev = await signInOidc(ctx, claims(['passbook_developers']), sign);
    expect(dev.roles).not.toContain('personal');
    expect(await personalOrgs(dev.userId)).toHaveLength(0);
    const admin = await signInOidc(ctx, claims(['wallet_admins']), sign);
    expect(await personalOrgs(admin.userId)).toHaveLength(1);
  });
});
