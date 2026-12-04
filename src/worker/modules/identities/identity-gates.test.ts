import { beforeAll, describe, expect, it } from 'vitest';
import { fixtures, makeEnv, makeOrg } from '../../../../test/helpers/index.ts';
import { refusedWhen, setLimit } from '../../../../test/helpers/limits.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { requireManagedSlot } from './identity-gates.ts';
import { managedIdentityCount } from './repo-provision.ts';

/** A brand starting its own Apple ID: the org's existing row takes a slot. */
const NEW_BRAND = 'new-brand';

let env: AppEnv;
beforeAll(async () => {
  env = await makeEnv();
});

const seedApple = (orgId: string, n: number) =>
  run(
    env.DB,
    `INSERT INTO signing_identities
       (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, is_default, created_at, provenance, rotation, cert_pem)
     VALUES (?, ?, 'm', ?, 'TEAM123456', 'env', ?, 0, 1, 'managed', 'auto', 'PEM')`,
    [`ml-${orgId}-${n}`, orgId, `pass.test.ml.${orgId}.${n}`, `ML${n}${orgId}`.toUpperCase()],
  );

const seedGoogle = (orgId: string) =>
  run(
    env.DB,
    `INSERT INTO wallet_credentials (id, scope, org_id, mode, provider, identity_hash, identity_hint, provenance, created_at, updated_at)
     VALUES (?, 'org', ?, 'live', 'google', ?, 'abcd', 'managed', 1, 1)`,
    [`mlg-${orgId}`, orgId, 'a'.repeat(64)],
  );

describe('identity.managed limit', () => {
  it('counts Apple and Google apart against the same limit', async () => {
    const ctx = createServiceContext(env);
    const org = await makeOrg(fixtures(env), { preset: 'premium' });
    await seedApple(org.id, 1);
    await seedGoogle(org.id);
    expect(await managedIdentityCount(env.DB, org.id, 'apple')).toBe(1);
    expect(await managedIdentityCount(env.DB, org.id, 'google')).toBe(1);
    expect(await refusedWhen(() => requireManagedSlot(ctx, org.id, 'apple', NEW_BRAND))).toBeNull();
    expect(await refusedWhen(() => requireManagedSlot(ctx, org.id, 'google'))).toBeNull();
    await setLimit(env.DB, org.id, 'identity.managed', 1);
    for (const provider of ['apple', 'google'] as const)
      expect(
        await refusedWhen(() =>
          requireManagedSlot(ctx, org.id, provider, provider === 'apple' ? NEW_BRAND : null),
        ),
      ).toMatchObject({
        status: 403,
        code: 'FEATURE_LIMIT_REACHED',
        feature: 'identity.managed',
        limit: 1,
        used: 1,
      });
  });

  it('one provider holding its share leaves the other free', async () => {
    const ctx = createServiceContext(env);
    const apple = await makeOrg(fixtures(env), { preset: 'premium' });
    await setLimit(env.DB, apple.id, 'identity.managed', 1);
    await seedApple(apple.id, 1);
    expect(
      (await refusedWhen(() => requireManagedSlot(ctx, apple.id, 'apple', NEW_BRAND)))?.code,
    ).toBe('FEATURE_LIMIT_REACHED');
    expect(await refusedWhen(() => requireManagedSlot(ctx, apple.id, 'google'))).toBeNull();
    const google = await makeOrg(fixtures(env), { preset: 'premium' });
    await setLimit(env.DB, google.id, 'identity.managed', 1);
    await seedGoogle(google.id);
    expect((await refusedWhen(() => requireManagedSlot(ctx, google.id, 'google')))?.code).toBe(
      'FEATURE_LIMIT_REACHED',
    );
    expect(
      await refusedWhen(() => requireManagedSlot(ctx, google.id, 'apple', NEW_BRAND)),
    ).toBeNull();
  });

  it('Backstage has none and an uncapped plan has no limit', async () => {
    const ctx = createServiceContext(env);
    const bs = await makeOrg(fixtures(env), { preset: 'business' });
    expect(
      await refusedWhen(() => requireManagedSlot(ctx, bs.id, 'apple', NEW_BRAND)),
    ).toMatchObject({
      code: 'FEATURE_NOT_INCLUDED',
    });
    const ent = await makeOrg(fixtures(env), { preset: 'enterprise' });
    await seedApple(ent.id, 1);
    expect(await refusedWhen(() => requireManagedSlot(ctx, ent.id, 'apple', NEW_BRAND))).toBeNull();
    await setLimit(env.DB, ent.id, 'identity.managed', 1);
    expect(
      (await refusedWhen(() => requireManagedSlot(ctx, ent.id, 'apple', NEW_BRAND)))?.code,
    ).toBe('FEATURE_LIMIT_REACHED');
  });
});
