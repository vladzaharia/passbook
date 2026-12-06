import { beforeAll, describe, expect, it } from 'vitest';
import { fixtures, makeEnv, makeOrg } from '../../../../test/helpers/index.ts';
import { setLimit } from '../../../../test/helpers/limits.ts';
import { first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { setOrgDefaultIdentity } from './repo-provision.ts';

let env: AppEnv;
beforeAll(async () => {
  env = await makeEnv();
});

const seedApple = (orgId: string) =>
  run(
    env.DB,
    `INSERT INTO signing_identities
       (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, is_default, created_at, provenance, rotation, cert_pem)
     VALUES (?, ?, 'm', ?, 'TEAM123456', 'env', ?, 0, 1, 'managed', 'auto', 'PEM')`,
    [`dflt-${orgId}`, orgId, `pass.test.dflt.${orgId}`, `DF${orgId}`.toUpperCase()],
  );

const defaultOf = async (orgId: string) =>
  (
    await first<{ d: string | null }>(
      env.DB,
      'SELECT default_identity_id AS d FROM orgs WHERE id = ?',
      [orgId],
    )
  )?.d;

describe('org default identity grant: identity.managed', () => {
  it('sets the default while the plan includes managed identities', async () => {
    const ctx = createJobContext(env, 'test');
    const org = await makeOrg(fixtures(env), { preset: 'premium' });
    await seedApple(org.id);
    await setOrgDefaultIdentity(ctx, org.id, `dflt-${org.id}`);
    expect(await defaultOf(org.id)).toBe(`dflt-${org.id}`);
  });

  it('the statement refuses when the stored limit is 0 and writes nothing', async () => {
    const ctx = createJobContext(env, 'test');
    const org = await makeOrg(fixtures(env), { preset: 'premium' });
    await seedApple(org.id);
    await setLimit(env.DB, org.id, 'identity.managed', 0);
    await expect(setOrgDefaultIdentity(ctx, org.id, `dflt-${org.id}`)).rejects.toMatchObject({
      name: 'ForbiddenError',
      status: 403,
      code: 'FEATURE_NOT_INCLUDED',
    });
    expect(await defaultOf(org.id)).toBeNull();
  });
});
