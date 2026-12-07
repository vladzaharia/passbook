// R2a2 item 11: GET /api/v1/session for a scoped org_sso row shows that org's session and no other org.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixtures, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { SessionResponseSchema } from '../../../shared/contracts/session.ts';
import { run } from '../../platform/db.ts';
import { grantScanMembership } from '../scan/test-kit.ts';
import { insertScopedSession } from './org-sso-test-fixtures.ts';
import { harness, type Jar, type TestHarness } from './test-support.ts';

let h: TestHarness;
const f = () => fixtures(h.env, h.clock);

async function read() {
  const user = await makeUser(f());
  const scope = await makeOrg(f(), { slug: `scope-${user.id}` });
  const other = await makeOrg(f(), { slug: `other-${user.id}`, name: 'Other Org Name' });
  const personal = await makeOrg(f(), { personalUserId: user.id, slug: `own-${user.id}` });
  await grantScanMembership(f(), scope.id, user.id, ['org_admin']);
  await grantScanMembership(f(), other.id, user.id, ['org_admin']);
  await run(h.env.DB, 'UPDATE users SET last_roles = ? WHERE id = ?', [
    JSON.stringify(['admin', 'personal', 'developer']),
    user.id,
  ]);
  const s = await insertScopedSession(h.env.DB, {
    userId: user.id,
    orgId: scope.id,
    now: h.clock.now(),
  });
  const res = await h.call('/api/v1/session', {
    cookies: new Map([['__Host-wallet_sid', s.cookieValue]]) as Jar,
  });
  const text = await res.text();
  return { res, text, body: JSON.parse(text), user, scope, other, personal };
}

beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

describe('GET /api/v1/session for a scoped org_sso row', () => {
  it('answers 200 as the scoped user with the org sign-on method and the user role alone', async () => {
    const { res, body, user } = await read();
    expect(res.status).toBe(200);
    expect(SessionResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ authenticated: true, amr: 'org_sso', roles: ['user'] });
    expect(body.user.id).toBe(user.id);
  });

  it('names no other membership org', async () => {
    const { text, other } = await read();
    expect(text).not.toContain(other.id);
    expect(text).not.toContain(other.slug);
    expect(text).not.toContain('Other Org Name');
  });

  it('names no personal org and grants no personal, developer or admin role', async () => {
    const { text, body, personal } = await read();
    expect(text).not.toContain(personal.id);
    expect(text).not.toContain(personal.slug);
    for (const role of ['personal', 'developer', 'admin']) expect(body.roles).not.toContain(role);
  });

  it('carries no workbench pin or org field at all', async () => {
    const { body } = await read();
    expect(Object.keys(body).sort()).toEqual(
      expect.not.arrayContaining(['workbench', 'org', 'orgs', 'memberships', 'scopeOrg']),
    );
  });
});
