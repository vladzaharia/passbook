import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth, fixtures, makeEnv, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { OrgMemberListSchema } from '../../../shared/contracts/org-membership.ts';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { orgRolesWithRule } from './org-rule-roles.ts';

const fake = fakeAuth();
const clock = new ManualClock();
let env: AppEnv;
const app = createApp({ stores: fake.stores, clock });

beforeAll(async () => {
  env = await makeEnv();
  fake.bindSessions(env.DB, clock);
});

async function rule(orgId: string, groupKey: string, creator: string, roles: string[] | null) {
  await run(
    env.DB,
    "INSERT INTO idp_groups (key, kind, friendly_name, created_at) VALUES (?, 'custom', 'Secret Crew Name', ?)",
    [groupKey, clock.now()],
  );
  await run(
    env.DB,
    'INSERT INTO idp_group_rules (id, group_key, org_id, org_roles, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [
      `rule-${groupKey}`,
      groupKey,
      orgId,
      roles ? JSON.stringify(roles) : null,
      creator,
      clock.now(),
    ],
  );
}

const members = async (orgId: string, headers: Record<string, string> = fake.admin()) => {
  const res = await app.request(`/api/v1/orgs/${orgId}/memberships`, { headers }, env);
  expect(res.status).toBe(200);
  const text = await res.text();
  return { text, body: OrgMemberListSchema.parse(JSON.parse(text)) };
};

describe('org roles that carry a Polaris ID group rule', () => {
  it('flags the roles of a rule and no others, without naming the group', async () => {
    const f = fixtures(env, clock);
    const person = await makeUser(f);
    const org = await makeOrg(f);
    await rule(org.id, 'secret_crew', person.id, ['pass_operator', 'read_only']);
    const { text, body } = await members(org.id);
    expect(body.idpRoles).toEqual(['org_admin', 'manager', 'pass_operator', 'read_only']);
    expect(text).not.toContain('secret_crew');
    expect(text).not.toContain('Secret Crew Name');
    expect(text).not.toContain(`rule-secret_crew`);
  });

  it('flags every role for a rule without roles, and nothing for an org without a rule', async () => {
    const f = fixtures(env, clock);
    const person = await makeUser(f);
    const open = await makeOrg(f);
    const plain = await makeOrg(f);
    await rule(open.id, 'open_crew', person.id, null);
    expect((await members(open.id)).body.idpRoles).toContain('manager');
    expect((await members(plain.id)).body.idpRoles).toEqual([]);
  });

  it('does not show another org its rule, nor an ended one', async () => {
    const f = fixtures(env, clock);
    const person = await makeUser(f);
    const mine = await makeOrg(f);
    const other = await makeOrg(f);
    await rule(other.id, 'other_crew', person.id, ['org_admin']);
    await rule(mine.id, 'ended_crew', person.id, ['read_only']);
    await run(env.DB, 'UPDATE idp_group_rules SET ended_at = ?, ended_by = ? WHERE group_key = ?', [
      clock.now(),
      person.id,
      'ended_crew',
    ]);
    expect((await members(mine.id)).body.idpRoles).toEqual([]);
  });

  it('applies the level ladder: a rule on Manager also flags Admin, not Viewer or Issuer', async () => {
    const f = fixtures(env, clock);
    const person = await makeUser(f);
    const org = await makeOrg(f);
    await rule(org.id, 'ladder_crew', person.id, ['manager']);
    expect((await members(org.id)).body.idpRoles).toEqual(['org_admin', 'manager']);
  });

  it('flags nothing for a deleted group or a deleted org', async () => {
    const f = fixtures(env, clock);
    const person = await makeUser(f);
    const gone = await makeOrg(f);
    const closed = await makeOrg(f);
    await rule(gone.id, 'gone_crew', person.id, null);
    await rule(closed.id, 'closed_crew', person.id, null);
    await run(env.DB, 'UPDATE idp_groups SET deleted_at = ? WHERE key = ?', [
      clock.now(),
      'gone_crew',
    ]);
    await run(env.DB, "UPDATE orgs SET status = 'deleted' WHERE id = ?", [closed.id]);
    expect((await members(gone.id)).body.idpRoles).toEqual([]);
    expect(await orgRolesWithRule(createServiceContext(env, { clock }), closed.id)).toEqual([]);
  });
});
