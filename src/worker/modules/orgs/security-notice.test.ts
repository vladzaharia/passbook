import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fixtures, makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

let h: TestHarness;
const f = () => fixtures(h.env, h.clock);
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

const body = { subject: 'Security notice', body: 'We contained an incident at 10:00.' };
const post = (orgId: string, headers: Record<string, string>, json: unknown = body) =>
  h.call(`/api/v1/platform/orgs/${orgId}/security-notice`, { method: 'POST', headers, json });
const admin = async () =>
  (await makeSession(f(), { userId: (await makeUser(f())).id, roles: ['admin', 'user'] })).headers;

async function orgWithAdmin(roles: string) {
  const org = await makeOrg(f());
  const user = await makeUser(f());
  const now = h.clock.now();
  const inv = f().ids.id();
  await run(
    h.env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [inv, org.id, user.primaryEmail, roles, f().ids.token(), now, now + 3600_000, now],
  );
  await run(
    h.env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [f().ids.id(), org.id, user.id, inv, roles, now],
  );
  return { org, email: user.primaryEmail };
}

describe('POST /platform/orgs/{id}/security-notice', () => {
  it('mails the org admins only and audits counts', async () => {
    const a = await orgWithAdmin('["org_admin"]');
    await orgWithAdmin('["org_admin"]');
    const res = await post(a.org.id, await admin());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: 1, failed: 0 });
    expect(h.mail.map((m) => m.to)).toEqual([a.email]);
    expect(h.mail[0]?.subject).toBe(body.subject);
    const rows = await all<{ action: string; detail: string }>(
      h.env.DB,
      "SELECT action, detail FROM audit_log WHERE action = 'org.security_notice'",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.detail).not.toContain(a.email);
  });

  it('skips a member who is not an org admin', async () => {
    const a = await orgWithAdmin('["read_only"]');
    const res = await post(a.org.id, await admin());
    expect(await res.json()).toEqual({ sent: 0, failed: 0 });
    expect(h.mail).toHaveLength(0);
  });

  it('is a platform admin person only and needs a fresh sign-in', async () => {
    const a = await orgWithAdmin('["org_admin"]');
    const user = await makeUser(f());
    const plain = (await makeSession(f(), { userId: user.id, roles: ['user'] })).headers;
    expect((await post(a.org.id, plain)).status).toBe(403);
    expect((await post(a.org.id, {})).status).toBe(401);
    const headers = await admin();
    h.clock.advance(700_000);
    await expectProblem(await post(a.org.id, headers), 403, 'STEP_UP_REQUIRED');
    expect(h.mail).toHaveLength(0);
  });

  it('refuses a one-line subject with a line break and an unknown org', async () => {
    const a = await orgWithAdmin('["org_admin"]');
    expect((await post(a.org.id, await admin(), { ...body, subject: 'a\nb' })).status).toBe(422);
    expect((await post(f().ids.id(), await admin())).status).toBe(404);
  });
});
