import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { fixtures, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { rule } from './access-test-fixtures.ts';
import { ruleSourcesForRoles } from './repo-sources.ts';

const db = env.DB;
const f = fixtures(env);

async function setup(ruleRoles: string[]) {
  const org = await makeOrg(f);
  const user = await makeUser(f);
  const key = `g${Math.random().toString(36).slice(2, 10)}`;
  await run(
    db,
    "INSERT INTO idp_groups (key, kind, friendly_name, created_by, created_at) VALUES (?, 'custom', 'gg', NULL, 1)",
    [key],
  );
  const id = await rule(f, key, org.id, user.id, ruleRoles);
  return async (held: string[]) =>
    (await ruleSourcesForRoles(db, org.id, JSON.stringify(held))).some((r) => r.rule_id === id);
}

describe('group rule role matching', () => {
  it('a level in a rule matches that level and every higher one', async () => {
    const matches = await setup(['read_only']);
    expect(await matches(['read_only'])).toBe(true);
    expect(await matches(['pass_operator'])).toBe(true);
    expect(await matches(['manager', 'template_author'])).toBe(true);
    expect(await matches(['org_admin'])).toBe(true);
    expect(await matches(['integration_admin'])).toBe(false);
  });

  it('a level does not match a lower one', async () => {
    const matches = await setup(['manager']);
    expect(await matches(['pass_operator'])).toBe(false);
    expect(await matches(['read_only'])).toBe(false);
    expect(await matches(['manager'])).toBe(true);
    expect(await matches(['org_admin'])).toBe(true);
  });

  it('Admin matches a rule that lists only add-ons', async () => {
    const matches = await setup(['template_reviewer']);
    expect(await matches(['org_admin'])).toBe(true);
    expect(await matches(['template_reviewer'])).toBe(true);
    expect(await matches(['manager'])).toBe(false);
  });
});
