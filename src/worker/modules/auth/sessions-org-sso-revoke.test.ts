import { describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  fixtures,
  makeApiKey,
  makeOrg,
  makeScanStaff,
  makeSession,
  makeUser,
} from '../../../../test/helpers/factories.ts';
import { first, run } from '../../platform/db.ts';
import { revokeOrgSsoSessions } from './sessions.ts';
import { harness } from './test-support.ts';

async function setup() {
  const h = await harness();
  const f = fixtures(h.env, h.clock);
  const orgA = await makeOrg(f);
  const orgB = await makeOrg(f);
  const user = await makeUser(f);
  const other = await makeUser(f);
  const ssoA = await makeSession(f, { userId: user.id, amr: 'org_sso', scopeOrg: orgA.id });
  const ssoB = await makeSession(f, { userId: user.id, amr: 'org_sso', scopeOrg: orgB.id });
  const polaris = await makeSession(f, { userId: user.id, roles: ['user'] });
  const otherSso = await makeSession(f, { userId: other.id, amr: 'org_sso', scopeOrg: orgA.id });
  const token = async (orgId: string) => {
    const key = await makeApiKey(f, { orgId });
    await run(
      h.env.DB,
      `INSERT INTO cli_sessions (id, device_hash, code_mac, state, client, created_at, expires_at, user_id, org_id, token_id)
       VALUES (?, ?, ?, 'approved', '{}', 1, 9, ?, ?, ?)`,
      [f.ids.id(), f.ids.token(), f.ids.token(), user.id, orgId, key.id],
    );
    return key.id;
  };
  const tokenA = await token(orgA.id);
  const tokenB = await token(orgB.id);
  const staffA = await makeScanStaff(f, { orgId: orgA.id });
  const staffB = await makeScanStaff(f, { orgId: orgB.id });
  for (const s of [staffA, staffB])
    await run(h.env.DB, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [user.id, s.id]);
  return { h, f, orgA, orgB, user, ssoA, ssoB, polaris, otherSso, tokenA, tokenB, staffA, staffB };
}

const revokedAt = (db: D1Database, hashOwner: string, org: string | null) =>
  first<{ n: number }>(
    db,
    `SELECT count(*) AS n FROM sessions WHERE user_id = ? AND revoked_at IS NOT NULL AND scope_org_id IS ?`,
    [hashOwner, org],
  );

describe('revokeOrgSsoSessions', () => {
  it('ends the org rows, tokens and staff sign-in of one org and nothing else', async () => {
    const t = await setup();
    const db = t.h.env.DB;
    const ctx = (await import('../../platform/service-context.ts')).createServiceContext(t.h.env);
    expect(await revokeOrgSsoSessions(ctx, t.user.id, t.orgA.id)).toBe(1);
    expect((await revokedAt(db, t.user.id, t.orgA.id))?.n).toBe(1);
    expect((await revokedAt(db, t.user.id, t.orgB.id))?.n).toBe(0);
    expect((await revokedAt(db, t.user.id, null))?.n).toBe(0);
    const key = (id: string) =>
      first<{ revoked_at: number | null }>(db, 'SELECT revoked_at FROM api_keys WHERE id = ?', [
        id,
      ]);
    expect((await key(t.tokenA))?.revoked_at).not.toBeNull();
    expect((await key(t.tokenB))?.revoked_at).toBeNull();
    const bump = (id: string) =>
      first<{ auth_bump: number }>(db, 'SELECT auth_bump FROM scan_staff WHERE id = ?', [id]);
    expect((await bump(t.staffA.id))?.auth_bump).toBe(1);
    expect((await bump(t.staffB.id))?.auth_bump).toBe(0);
    t.h.restore();
  });
});

describe('logout?all=1 for an org sign-on session', () => {
  it('ends that org alone, behind the CSRF token', async () => {
    const t = await setup();
    const call = (csrf?: string) =>
      t.h.call('/auth/logout?all=1', {
        method: 'POST',
        cookies: new Map([['__Host-wallet_sid', t.ssoA.cookieValue]]),
        headers: { accept: 'application/json', ...(csrf ? { 'x-csrf-token': csrf } : {}) },
      });
    await expectProblem(await call(), 403, 'CSRF_TOKEN');
    expect((await revokedAt(t.h.env.DB, t.user.id, t.orgA.id))?.n).toBe(0);
    expect((await call(t.ssoA.csrf)).status).toBe(200);
    expect((await revokedAt(t.h.env.DB, t.user.id, t.orgA.id))?.n).toBe(1);
    expect((await revokedAt(t.h.env.DB, t.user.id, t.orgB.id))?.n).toBe(0);
    expect((await revokedAt(t.h.env.DB, t.user.id, null))?.n).toBe(0);
    const keyB = await first<{ revoked_at: number | null }>(
      t.h.env.DB,
      'SELECT revoked_at FROM api_keys WHERE id = ?',
      [t.tokenB],
    );
    expect(keyB?.revoked_at).toBeNull();
    t.h.restore();
  });
});
