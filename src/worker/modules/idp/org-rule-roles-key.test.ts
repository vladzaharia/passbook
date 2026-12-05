import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixtures, makeApiKey, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { OrgMemberListSchema } from '../../../shared/contracts/org-membership.ts';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

describe('org roles with a Polaris ID rule, read by a tenant key', () => {
  it('gives a key with members:read the roles and no group name', async () => {
    const f = fixtures(h.env, h.clock);
    const person = await makeUser(f);
    const org = await makeOrg(f);
    await run(
      h.env.DB,
      "INSERT INTO idp_groups (key, kind, friendly_name, created_at) VALUES ('keyed_crew', 'custom', 'Secret Crew Name', ?)",
      [h.clock.now()],
    );
    await run(
      h.env.DB,
      `INSERT INTO idp_group_rules (id, group_key, org_id, org_roles, created_by, created_at)
       VALUES ('rule-keyed', 'keyed_crew', ?, '["read_only"]', ?, ?)`,
      [org.id, person.id, h.clock.now()],
    );
    const key = await makeApiKey(f, {
      orgId: org.id,
      scopes: ['members:read'],
      expiresAt: h.clock.now() + 86_400_000,
    });
    const res = await h.call(`/api/v1/orgs/${org.id}/memberships`, { headers: key.headers });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(OrgMemberListSchema.parse(JSON.parse(text)).idpRoles).toEqual([
      'org_admin',
      'manager',
      'pass_operator',
      'read_only',
    ]);
    for (const secret of ['keyed_crew', 'Secret Crew Name', 'rule-keyed'])
      expect(text).not.toContain(secret);
  });
});
