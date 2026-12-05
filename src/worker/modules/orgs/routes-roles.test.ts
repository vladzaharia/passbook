import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth, fixtures, makeEnv, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { OrgRoleCatalogSchema } from '../../../shared/contracts/org-roles.ts';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { ROLE_GRANTS } from '../../platform/org-role-grants.ts';

const fake = fakeAuth();
const clock = new ManualClock();
let env: AppEnv;
const app = createApp({ stores: fake.stores, clock });
const read = (orgId: string, headers: Record<string, string>) =>
  app.request(`/api/v1/orgs/${orgId}/roles`, { headers }, env);

beforeAll(async () => {
  env = await makeEnv();
  fake.bindSessions(env.DB, clock);
  fake.bindApiKeys(env, clock);
  await run(
    env.DB,
    "INSERT OR IGNORE INTO users (id, primary_email, created_at) VALUES ('admin-1', 'roles-platform-admin@example.test', ?)",
    [clock.now()],
  );
});

async function member(preset?: string, roles = '["read_only"]') {
  const f = fixtures(env, clock);
  const org = await makeOrg(f, preset ? { preset } : {});
  const user = await makeUser(f);
  const invitationId = f.ids.id();
  const now = clock.now();
  await run(
    env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [invitationId, org.id, user.primaryEmail, roles, f.ids.token(), now, now + 1000, now],
  );
  await run(
    env.DB,
    'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [f.ids.id(), org.id, user.id, invitationId, roles, now],
  );
  return { orgId: org.id, headers: fake.user(user.id) };
}

describe('GET /api/v1/orgs/{id}/roles', () => {
  it('lists levels highest first and add-ons, with grants', async () => {
    const m = await member();
    const res = await read(m.orgId, m.headers);
    expect(res.status).toBe(200);
    const body = OrgRoleCatalogSchema.parse(await res.json());
    expect(body.levels.map((r) => [r.role, r.label, r.rank])).toEqual([
      ['org_admin', 'Admin', 4],
      ['manager', 'Manager', 3],
      ['pass_operator', 'Issuer', 2],
      ['read_only', 'Viewer', 1],
    ]);
    expect(body.addOns.map((r) => r.label)).toEqual([
      'Designer',
      'Approver',
      'Integrations',
      'Billing',
    ]);
    expect(
      body.levels.every((r) => r.available && !r.requiresAdvanced && r.includedFrom === null),
    ).toBe(true);
    expect(body.addOns.every((r) => r.requiresAdvanced)).toBe(true);
    expect(body.levels[1]?.capabilities).toEqual(ROLE_GRANTS.manager);
  });

  it('marks add-ons unavailable without roles.advanced and names the first plan', async () => {
    const m = await member('starter');
    const body = OrgRoleCatalogSchema.parse(await (await read(m.orgId, m.headers)).json());
    expect(body.addOns.every((r) => !r.available)).toBe(true);
    expect(body.addOns[0]?.includedFrom).toEqual({ id: 'business', name: 'Backstage' });
    expect(body.levels.every((r) => r.available)).toBe(true);
  });

  it('reads the same catalogue for an org_admin: org:read is not role-gated', async () => {
    const reader = await member(undefined, '["read_only"]');
    const admin = await member(undefined, '["org_admin"]');
    const a = await (await read(admin.orgId, admin.headers)).json();
    const r = await (await read(reader.orgId, reader.headers)).json();
    expect({ ...(a as object), orgId: '' }).toEqual({ ...(r as object), orgId: '' });
  });

  it('serves an org:read key for its own org and refuses it for another', async () => {
    const own = await member();
    const other = await member();
    const key = fake.apiKey({ orgId: own.orgId, scopes: ['org:read'] });
    expect((await read(own.orgId, key)).status).toBe(200);
    expect((await read(other.orgId, key)).status).toBe(403);
    const lacking = fake.apiKey({ orgId: own.orgId, scopes: ['passes:read'] });
    expect((await read(own.orgId, lacking)).status).toBe(403);
  });

  it('refuses a caller with no membership', async () => {
    const f = fixtures(env, clock);
    const org = await makeOrg(f);
    const stranger = await makeUser(f);
    expect((await read(org.id, fake.user(stranger.id))).status).toBe(403);
  });
});
