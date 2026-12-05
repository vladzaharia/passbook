import { describe, expect, it } from 'vitest';
import { fixtures, makeEnv, makeOrg, setLimit } from '../../../../test/helpers/index.ts';
import { FeatureNotIncludedError, ValidationError } from '../../platform/errors.ts';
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
    await expect(check(['pass_operator'])).resolves.toBeUndefined();
  });

  it('refuses a new advanced role below the plan', async () => {
    const check = await setup(0);
    await expect(check(['template_author'])).rejects.toBeInstanceOf(FeatureNotIncludedError);
  });

  it('keeps an advanced role the member already holds after a downgrade', async () => {
    const check = await setup(0);
    await expect(check(['template_author'], ['template_author'])).resolves.toBeUndefined();
  });

  it('lets the base levels through below the plan, Manager included', async () => {
    const check = await setup(0);
    await expect(check(['manager'])).resolves.toBeUndefined();
  });

  it('gates Billing like the other add-ons', async () => {
    const below = await setup(0);
    await expect(below(['manager', 'billing'])).rejects.toBeInstanceOf(FeatureNotIncludedError);
    await expect(below(['billing'], ['billing'])).resolves.toBeUndefined();
    const included = await setup(1);
    await expect(included(['manager', 'billing'])).resolves.toBeUndefined();
    await expect(included(['billing'])).resolves.toBeUndefined();
  });

  it.each([
    [['read_only', 'pass_operator']],
    [['manager', 'org_admin']],
    [['org_admin', 'template_author']],
    [[]],
  ])('refuses the set %j with ROLE_SET_INVALID', async (roles) => {
    const check = await setup(1);
    const error = await check(roles).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error).toMatchObject({ code: 'ROLE_SET_INVALID' });
  });

  it('accepts an add-on alone and a level with several add-ons', async () => {
    const check = await setup(1);
    await expect(check(['template_reviewer'])).resolves.toBeUndefined();
    await expect(check(['manager', 'template_author', 'billing'])).resolves.toBeUndefined();
  });

  it('allows an advanced role on a plan that includes it', async () => {
    const check = await setup(1);
    await expect(check(['template_author'])).resolves.toBeUndefined();
  });
});
