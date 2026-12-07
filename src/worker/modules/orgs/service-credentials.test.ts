import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  fixtures,
  makeApiKey,
  makeOrg,
  makePass,
  makeScanner,
  makeScanStaff,
  makeSession,
  makeTemplate,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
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
const sessionOpen = async (cookieValue: string) =>
  (await count(
    'SELECT count(*) n FROM sessions WHERE revoked_at IS NULL AND id_hash = ?',
    await sha256Hex(cookieValue),
  )) ?? 0;
async function seed(orgId: string) {
  const key = await makeApiKey(f(), { orgId, scopes: ['passes:read'] });
  const scanner = await makeScanner(f(), { orgId });
  await pending(orgId);
  await endpoint(orgId);
  const session = await member(orgId);
  return { key, session, scanner: scanner.id };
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
    await run(
      h.env.DB,
      `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id, created_by_name,
         creator_epoch, binding, lock, target_count, created_at)
       SELECT 'tj-d15-org', org_id, mode, 'spares', 'pending', id, 'user', 'u', '', '{}', NULL, 'none', 1, 0
       FROM scanners WHERE id = ?`,
      [fresh.scanner],
    );

    const res = await revoke(org.id, who.headers, since);
    expect(res.status).toBe(200);
    expect(
      await first(h.env.DB, `SELECT state, error_code FROM nfc_tag_jobs WHERE id = 'tj-d15-org'`),
    ).toEqual({ state: 'cancelled', error_code: 'DEVICE_REVOKED' });
    expect(
      await count(
        `SELECT count(*) n FROM audit_log WHERE action = 'tag.job.cancelled' AND target_id = ?`,
        'tj-d15-org',
      ),
    ).toBe(1);
    expect(await res.json()).toMatchObject({
      keys: 1,
      scanners: 1,
      invitations: 1,
      memberships: 1,
      sessions: 1,
      endpoints: 1,
    });
    const revoked = (table: string, id: string) =>
      first<{ at: number | null }>(h.env.DB, `SELECT revoked_at at FROM ${table} WHERE id = ?`, [
        id,
      ]);
    expect((await revoked('api_keys', old.key.id))?.at).toBeNull();
    expect((await revoked('api_keys', fresh.key.id))?.at).not.toBeNull();
    expect((await revoked('scanners', old.scanner))?.at).toBeNull();
    expect((await revoked('scanners', fresh.scanner))?.at).not.toBeNull();
    expect(await sessionOpen(old.session.cookieValue)).toBe(1);
    expect(await sessionOpen(fresh.session.cookieValue)).toBe(0);
    expect(
      await count(
        `SELECT count(*) n FROM audit_log WHERE target_id = ? AND action = 'org.credentials.revoke'`,
        org.id,
      ),
    ).toBe(2);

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

  it('leaves every other org alone', async () => {
    const org = await makeOrg(f());
    const since = h.clock.now();
    h.clock.advance(HOUR);
    const other = await makeOrg(f());
    const theirs = await seed(other.id);
    const mine = await seed(org.id);
    const who = await admin();
    await suspend(org.id, who.headers);
    expect((await revoke(org.id, who.headers, since)).status).toBe(200);
    const none = (table: string, cond: string) =>
      count(`SELECT count(*) n FROM ${table} WHERE org_id = ? AND ${cond}`, other.id);
    expect(await none('api_keys', 'revoked_at IS NOT NULL')).toBe(0);
    expect(await none('scanners', 'revoked_at IS NOT NULL')).toBe(0);
    expect(await none('org_invitations', 'revoked_at IS NOT NULL')).toBe(0);
    expect(await none('org_memberships', 'revoked_at IS NOT NULL')).toBe(0);
    expect(await none('webhook_endpoints', "status = 'paused'")).toBe(0);
    expect(await sessionOpen(theirs.session.cookieValue)).toBe(1);
    expect(await sessionOpen(mine.session.cookieValue)).toBe(0);
  });

  it('ends a scanner paired again since the time and a pending pair code', async () => {
    const org = await makeOrg(f());
    const repaired = await makeScanner(f(), { orgId: org.id });
    const coded = await makeScanner(f(), { orgId: org.id });
    h.clock.advance(DAY);
    const since = h.clock.now();
    await run(h.env.DB, 'UPDATE scanners SET paired_at = ? WHERE id = ?', [since + 1, repaired.id]);
    await run(
      h.env.DB,
      'UPDATE scanners SET pair_code_hash = ?, pair_expires_at = ? WHERE id = ?',
      ['hash', since + HOUR, coded.id],
    );
    const who = await admin();
    await suspend(org.id, who.headers);
    const res = await revoke(org.id, who.headers, since);
    expect(await res.json()).toMatchObject({ scanners: 1 });
    expect(
      await first(h.env.DB, 'SELECT revoked_at, revoked_reason FROM scanners WHERE id = ?', [
        repaired.id,
      ]),
    ).toMatchObject({ revoked_reason: 'credentials_revoked' });
    expect(
      await first(h.env.DB, 'SELECT revoked_at, pair_code_hash FROM scanners WHERE id = ?', [
        coded.id,
      ]),
    ).toMatchObject({ revoked_at: null, pair_code_hash: null });
  });

  it('disables staff added since the time', async () => {
    const org = await makeOrg(f());
    const since = h.clock.now() + HOUR;
    h.clock.advance(2 * HOUR);
    const now = h.clock.now();
    await run(
      h.env.DB,
      `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, created_at, updated_at)
       VALUES ('s1', ?, 'New', 'door', 'x', ?, ?, ?)`,
      [org.id, now, now, now],
    );
    const who = await admin();
    await suspend(org.id, who.headers);
    expect(await (await revoke(org.id, who.headers, since)).json()).toMatchObject({ staff: 1 });
    expect(
      (
        await first<{ d: number | null }>(
          h.env.DB,
          "SELECT disabled_at d FROM scan_staff WHERE id = 's1'",
        )
      )?.d,
    ).not.toBeNull();
  });

  it('refuses an org that is not suspended', async () => {
    const org = await makeOrg(f());
    const who = await admin();
    await expectProblem(await revoke(org.id, who.headers, h.clock.now()), 409, 'ORG_NOT_SUSPENDED');
  });

  it('refuses a time older than 90 days and treats a future time as now', async () => {
    const org = await makeOrg(f());
    const who = await admin();
    await suspend(org.id, who.headers);
    await expectProblem(
      await revoke(org.id, who.headers, h.clock.now() - 91 * DAY),
      422,
      'VALIDATION',
    );
    expect((await revoke(org.id, who.headers, h.clock.now() + HOUR)).status).toBe(200);
  });

  it('ends badge links, badge PINs and developer invitations made since, in this org only', async () => {
    const org = await makeOrg(f());
    const other = await makeOrg(f());
    const user = await makeUser(f());
    const template = makeTemplate();
    const oldStaff = await makeScanStaff(f(), { orgId: org.id, role: 'manager' });
    const otherStaff = await makeScanStaff(f(), { orgId: other.id, role: 'manager' });
    h.clock.advance(DAY);
    const since = h.clock.now();
    const link = async (orgId: string, staffId: string) => {
      const pass = await makePass(f(), { orgId, template: template.resolved });
      await run(
        h.env.DB,
        `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_at)
         VALUES (?, ?, ?, ?, 'live', ?)`,
        [f().ids.id(), orgId, staffId, pass.id, since + 1],
      );
    };
    await link(org.id, oldStaff.id);
    await link(other.id, otherStaff.id);
    await run(h.env.DB, 'UPDATE scan_staff SET badge_pin_set_at = ? WHERE id IN (?, ?)', [
      since + 1,
      oldStaff.id,
      otherStaff.id,
    ]);
    const invite = (orgId: string) =>
      run(
        h.env.DB,
        `INSERT INTO developer_invitations (id, org_id, email, token_hash, created_by_user, created_at, expires_at, claim_until)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          f().ids.id(),
          orgId,
          `d${f().ids.token(6)}@example.test`,
          f().ids.token(),
          user.id,
          since + 1,
          since + HOUR,
          since + HOUR,
        ],
      );
    await invite(org.id);
    await invite(other.id);
    const who = await admin();
    await suspend(org.id, who.headers);

    const res = await revoke(org.id, who.headers, since);
    expect(await res.json()).toMatchObject({ staff: 1, developerInvitations: 1 });
    const q = (table: string, cond: string, orgId: string) =>
      count(`SELECT count(*) n FROM ${table} WHERE org_id = ? AND ${cond}`, orgId);
    expect(await q('scan_staff_badges', 'ended_at IS NOT NULL', org.id)).toBe(1);
    expect(await q('scan_staff', 'disabled_at IS NOT NULL', org.id)).toBe(1);
    expect(await q('developer_invitations', 'revoked_at IS NOT NULL', org.id)).toBe(1);
    expect(await q('scan_staff_badges', 'ended_at IS NOT NULL', other.id)).toBe(0);
    expect(await q('scan_staff', 'disabled_at IS NOT NULL', other.id)).toBe(0);
    expect(await q('developer_invitations', 'revoked_at IS NOT NULL', other.id)).toBe(0);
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
    expect(keyRes.status).toBe(403);
    const user = await makeUser(f());
    const plain = await makeSession(f(), { userId: user.id, roles: ['user'] });
    expect((await revoke(org.id, plain.headers, h.clock.now())).status).toBe(403);
  });
});
