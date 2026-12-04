import { describe, expect, it } from 'vitest';
import { fixtures, makeEnv, makeOrg, setLimit } from '../../../../test/helpers/index.ts';
import { FeatureNotIncludedError } from '../../platform/errors.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { assertRolesEntitled } from './role-gate.ts';

async function setup(advanced: 0 | 1) {
  const f = fixtures(await makeEnv());
  const ctx = createServiceContext(f.env, { clock: f.clock });
  const org = await makeOrg(f);
  await setLimit(f.env.DB, org.id, 'roles.advanced', advanced);
  return (roles: string[], held: string[] = []) => assertRolesEntitled(ctx, org.id, roles, held);
}

describe('assertRolesEntitled', () => {
  it('lets basic roles through below the plan', async () => {
    const check = await setup(0);
    await expect(check(['org_admin', 'pass_operator', 'read_only'])).resolves.toBeUndefined();
  });

  it('refuses a new advanced role below the plan', async () => {
    const check = await setup(0);
    await expect(check(['template_author'])).rejects.toBeInstanceOf(FeatureNotIncludedError);
  });

  it('keeps an advanced role the member already holds after a downgrade', async () => {
    const check = await setup(0);
    await expect(check(['template_author'], ['template_author'])).resolves.toBeUndefined();
  });

  it('allows an advanced role on a plan that includes it', async () => {
    const check = await setup(1);
    await expect(check(['template_author'])).resolves.toBeUndefined();
  });
});
