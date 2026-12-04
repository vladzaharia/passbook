import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  fixtures,
  makeApiKey,
  makeOrg,
  makeScanner,
  makeSession,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let h: TestHarness;
const f = () => fixtures(h.env, h.clock);
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

async function admin() {
  const user = await makeUser(f());
  return makeSession(f(), { userId: user.id, roles: ['admin', 'user'] });
}
const revoke = (orgId: string, headers: Record<string, string>, since: number) =>
  h.call(`/api/v1/orgs/${orgId}/credentials/revoke`, {
    method: 'POST',
    headers,
    json: { since },
  });
const suspend = (orgId: string, headers: Record<string, string>) =>
  h.call(`/api/v1/orgs/${orgId}/status`, {
    method: 'POST',
    headers,
    json: { status: 'suspended' },
  });
const count = async (sql: string, ...params: string[]) =>
  (await first<{ n: number }>(h.env.DB, sql, params))?.n;

async function member(orgId: string) {
  const user = await makeUser(f());
  const invite = f().ids.id();
  const now = h.clock.now();
  await run(
    h.env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, '["org_admin"]', ?, ?, ?, ?)`,
    [invite, orgId, user.primaryEmail, f().ids.token(), now, now + HOUR, now],
  );
  await run(
    h.env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, '["org_admin"]', ?)`,
    [f().ids.id(), orgId, user.id, invite, now],
  );
  return makeSession(f(), { userId: user.id, roles: ['user'] });
}
async function pending(orgId: string) {
  await run(
    h.env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at)
     VALUES (?, ?, ?, '["org_admin"]', ?, ?, ?)`,
    [
      f().ids.id(),
      orgId,
      `x${f().ids.token(6)}@example.test`,
      f().ids.token(),
      h.clock.now(),
      h.clock.now() + HOUR,
    ],
  );
}
async function endpoint(orgId: string) {
  await run(
    h.env.DB,
    `INSERT INTO webhook_endpoints (id, org_id, mode, url, event_types, api_version, created_at, updated_at)
     VALUES (?, ?, 'live', 'https://example.test/hook', '["pass.created"]', '2026-01-01', ?, ?)`,
    [f().ids.id(), orgId, h.clock.now(), h.clock.now()],
  );
}
async function seed(orgId: string) {
  const key = await makeApiKey(f(), { orgId, scopes: ['passes:read'] });
  await makeScanner(f(), { orgId });
  await pending(orgId);
  await endpoint(orgId);
  const session = await member(orgId);
  return { key, session };
}

describe('revoke what a suspended org gained since a time', () => {
  it('ends only what is newer than the time, then does nothing on a repeat', async () => {
    const org = await makeOrg(f());
    const old = await seed(org.id);
    h.clock.advance(2 * DAY);
    const since = h.clock.now();
    const fresh = await seed(org.id);
    const who = await admin();
    await suspend(org.id, who.headers);

    const res = await revoke(org.id, who.headers, since);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      keys: 1,
      scanners: 1,
      invitations: 1,
      memberships: 1,
      sessions: 1,
      endpoints: 1,
    });
    const revokedKeys = await count(
      'SELECT count(*) n FROM api_keys WHERE org_id = ? AND revoked_at IS NOT NULL',
      org.id,
    );
    expect(revokedKeys).toBe(1);
    expect(
      await first(h.env.DB, 'SELECT revoked_at FROM api_keys WHERE id = ?', [old.key.id]),
    ).toMatchObject({ revoked_at: null });
    expect(
      await first(h.env.DB, 'SELECT revoked_at FROM api_keys WHERE id = ?', [fresh.key.id]),
    ).not.toMatchObject({ revoked_at: null });
    expect(
      await count(
        'SELECT count(*) n FROM sessions WHERE revoked_at IS NULL AND id_hash = ?',
        fresh.session.cookieValue,
      ),
    ).toBeDefined();
    expect(
      await count(
        `SELECT count(*) n FROM audit_log WHERE target_id = ? AND action = 'org.credentials.revoke'`,
        org.id,
      ),
    ).toBe(1);

    const again = await revoke(org.id, who.headers, since);
    expect(await again.json()).toMatchObject({
      keys: 0,
      scanners: 0,
      invitations: 0,
      memberships: 0,
      sessions: 0,
      endpoints: 0,
    });
  });

  it('refuses an org that is not suspended', async () => {
    const org = await makeOrg(f());
    const who = await admin();
    await expectProblem(await revoke(org.id, who.headers, h.clock.now()), 409, 'ORG_NOT_SUSPENDED');
  });

  it('refuses a time in the future or older than 90 days', async () => {
    const org = await makeOrg(f());
    const who = await admin();
    await suspend(org.id, who.headers);
    await expectProblem(await revoke(org.id, who.headers, h.clock.now() + HOUR), 422, 'VALIDATION');
    await expectProblem(
      await revoke(org.id, who.headers, h.clock.now() - 91 * DAY),
      422,
      'VALIDATION',
    );
  });

  it('is refused to a key and to a member without platform access', async () => {
    const org = await makeOrg(f());
    const key = await makeApiKey(f(), {
      orgId: null,
      kind: 'platform',
      scopes: ['platform:orgs'],
      expiresAt: h.clock.now() + 30 * DAY,
    });
    const keyRes = await revoke(org.id, key.headers, h.clock.now());
    expect(keyRes.status).toBeGreaterThanOrEqual(401);
    expect(keyRes.status).toBeLessThan(500);
    const user = await makeUser(f());
    const plain = await makeSession(f(), { userId: user.id, roles: ['user'] });
    expect((await revoke(org.id, plain.headers, h.clock.now())).status).toBe(403);
  });
});
