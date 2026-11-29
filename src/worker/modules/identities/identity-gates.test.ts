import { beforeAll, describe, expect, it } from 'vitest';
import { fixtures, makeEnv, makeOrg } from '../../../../test/helpers/index.ts';
import { refusedWhen, setLimit } from '../../../../test/helpers/limits.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { requireManagedSlot } from './identity-gates.ts';
import { managedIdentityCount } from './repo-provision.ts';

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
  it('All Access allows 3 and refuses the 4th, counting Apple and Google together', async () => {
    const org = await makeOrg(fixtures(env), { preset: 'premium' });
    const ctx = createServiceContext(env);
    await seedApple(org.id, 1);
    await seedGoogle(org.id);
    expect(await refusedWhen(() => requireManagedSlot(ctx, org.id))).toBeNull();
    await seedApple(org.id, 2);
    expect(await managedIdentityCount(env.DB, org.id)).toBe(3);
    expect(await refusedWhen(() => requireManagedSlot(ctx, org.id))).toMatchObject({
      status: 403,
      code: 'FEATURE_LIMIT_REACHED',
      feature: 'identity.managed',
      limit: 3,
      used: 3,
    });
  });

  it('Backstage has none and an uncapped plan has no limit', async () => {
    const ctx = createServiceContext(env);
    const bs = await makeOrg(fixtures(env), { preset: 'business' });
    expect(await refusedWhen(() => requireManagedSlot(ctx, bs.id))).toMatchObject({
      code: 'FEATURE_NOT_INCLUDED',
    });
    const ent = await makeOrg(fixtures(env), { preset: 'enterprise' });
    await seedApple(ent.id, 1);
    await seedApple(ent.id, 2);
    expect(await refusedWhen(() => requireManagedSlot(ctx, ent.id))).toBeNull();
    await setLimit(env.DB, ent.id, 'identity.managed', 2);
    expect((await refusedWhen(() => requireManagedSlot(ctx, ent.id)))?.code).toBe(
      'FEATURE_LIMIT_REACHED',
    );
  });
});
