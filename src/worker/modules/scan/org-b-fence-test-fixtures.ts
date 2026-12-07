import { expect } from 'vitest';
import { fixtures, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';
import { grantScanMembership } from './test-kit.ts';

/** Org sign-on user as an admin member of both orgs. */
export async function signInOrg(env: { DB: D1Database }, now: number, org: string, userId: string) {
  const inv = crypto.randomUUID();
  await run(
    env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [inv, org, `${inv}@x.test`, '["org_admin"]', inv, now, now + 3_600_000, now],
  );
  await run(
    env.DB,
    'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [crypto.randomUUID(), org, userId, inv, '["org_admin"]', now],
  );
}

/** Two orgs on the scan kit, and headers for an org sign-on session scoped to org A that is a member of both. */
export function orgBFenceKit() {
  const s = scanningSessionsFixture();
  const st = { orgA: '', orgB: '', headers: {} as Record<string, string> };

  async function setup() {
    await s.setup();
    const f = fixtures(s.kit.env, s.kit.clock);
    st.orgA = s.kit.org.id;
    st.orgB = (await makeOrg(f)).id;
    await grantScanMembership(f, st.orgB, 'admin-1');
    const user = await makeUser(f);
    const now = s.kit.clock.now();
    await signInOrg(s.kit.env, now, st.orgA, user.id);
    await signInOrg(s.kit.env, now, st.orgB, user.id);
    st.headers = s.fake.orgSso({ scopeOrg: st.orgA, userId: user.id });
    return f;
  }

  const snap = async (table: string, id: string) =>
    JSON.stringify(await all(s.kit.env.DB, `SELECT * FROM ${table} WHERE id = ?`, [id]));

  /** One refused row (404, or `status`): the call changes nothing in `table`. */
  async function expectFenced(
    method: string,
    path: string,
    table: string,
    id: string,
    body?: unknown,
    status = 404,
  ) {
    const before = await snap(table, id);
    const response = await s.call(method, path, body, st.headers);
    expect(response.status, await response.clone().text()).toBe(status);
    expect(await snap(table, id)).toBe(before);
  }

  return { s, st, setup, snap, expectFenced };
}
