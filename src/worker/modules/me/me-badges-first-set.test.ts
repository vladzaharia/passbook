import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  fixtures,
  makeOrg,
  makePass,
  makeScanStaff,
  makeSession,
  makeTemplate,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import { setupCodeMac } from '../scan/badge-setup.ts';
import { grantScanMembership } from '../scan/test-kit.ts';

let h: TestHarness;
let mail: { to: string; subject: string; text: string }[];
beforeEach(async () => {
  h = await harness();
  mail = [];
  Object.assign(h.env, {
    EMAIL: {
      send: async (m: { to: string; subject: string; text: string }) => {
        mail.push(m);
        return { messageId: `m-${mail.length}` };
      },
    } as unknown as AppEnv['EMAIL'],
  });
});
afterEach(() => h.restore());

const STAFF_PIN = '358142';
const NEW_PIN = '482913';
const GOOD = '7KCM-4XHF';
const WRONG = '2CFH-JKMP';
const DAY = 24 * 60 * 60_000;

/** A staff member, a Live badge on a pass the session user owns, and (by default) a live setup code. */
async function setup(opts: { code?: boolean; mode?: 'live' | 'test'; authTime?: number } = {}) {
  const f = fixtures(h.env, h.clock);
  const user = await makeUser(f);
  const session = await makeSession(f, { userId: user.id, authTime: opts.authTime });
  const org = await makeOrg(f, { name: 'Acme' });
  const staff = await makeScanStaff(f, { orgId: org.id, role: 'door', pin: STAFF_PIN });
  const link = async (mode: 'live' | 'test', owner = user.id) => {
    const pass = await makePass(f, {
      orgId: org.id,
      template: makeTemplate({ id: `tpl-${mode}-${f.ids.id()}` }).resolved,
      ownerUserId: owner,
      mode,
      holderEmail: 'holder@org.test',
    });
    const id = f.ids.id();
    await run(
      h.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
      [id, org.id, staff.id, pass.id, mode, h.clock.now()],
    );
    return id;
  };
  const issue = async (badgeId: string, code = GOOD, ttl = 7 * DAY) => {
    const issuedAt = h.clock.now() - 1000;
    const { hash, macVersion } = await setupCodeMac(h.env, {
      orgId: org.id,
      badgeId,
      issuedAt,
      code,
    });
    await run(
      h.env.DB,
      `UPDATE scan_staff_badges SET setup_code_hash = ?, setup_mac_version = ?, setup_issued_at = ?,
         setup_expires_at = ? WHERE id = ?`,
      [hash, macVersion, issuedAt, issuedAt + ttl, badgeId],
    );
  };
  const badgeId = await link(opts.mode ?? 'live');
  if (opts.code !== false) await issue(badgeId);
  return { f, user, session, org, staff, badgeId, link, issue };
}

const put = (staffId: string, headers: Record<string, string>, body: unknown) =>
  h.call(`/api/v1/me/badges/${staffId}/pin`, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const first_ = (badgeId: string, setupCode = GOOD, pin = NEW_PIN) => ({ badgeId, setupCode, pin });
const code = async (res: Response) => ((await res.json()) as { code?: string }).code;
const staffRow = (id: string) =>
  first<{ h: string | null; e: number }>(
    h.env.DB,
    'SELECT badge_pin_hash AS h, auth_epoch AS e FROM scan_staff WHERE id = ?',
    [id],
  );
const counts = (userId: string, orgId: string) =>
  all<{ key: string; count: number }>(
    h.env.DB,
    'SELECT key, count FROM counters WHERE key LIKE ? OR key = ?',
    [`scan:bsetup:${orgId}:%`, `scan:bpin-user:${userId}`],
  );
const pinAudit = (orgId: string) =>
  all<{ detail: string }>(
    h.env.DB,
    "SELECT detail FROM audit_log WHERE action = 'scan_staff.badge_pin_set' AND org_id = ?",
    [orgId],
  );

describe('PUT /me/badges/{staffId}/pin: first set by setup code', () => {
  it('sets the PIN from a typed code, releases the code count, keeps the user count, clears the code', async () => {
    const { session, staff, org, user, badgeId } = await setup();
    const before = await staffRow(staff.id);
    const res = await put(staff.id, session.headers, first_(badgeId, '7kcm 4xhf'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const after = await staffRow(staff.id);
    expect(after?.h).toBeTruthy();
    expect(after?.e).toBeGreaterThan(before?.e ?? 0);
    expect(JSON.parse((await pinAudit(org.id))[0]?.detail ?? '{}')).toMatchObject({
      first: true,
      via: 'setup_code',
    });
    const c = await counts(user.id, org.id);
    expect(c.find((r) => r.key.startsWith('scan:bsetup:'))?.count).toBe(0);
    expect(c.find((r) => r.key.startsWith('scan:bpin-user:'))?.count).toBe(1);
    const link = await first<{ h: string | null }>(
      h.env.DB,
      'SELECT setup_code_hash AS h FROM scan_staff_badges WHERE id = ?',
      [badgeId],
    );
    expect(link?.h).toBeNull();
    expect(mail.map((m) => m.to)).toContain('holder@org.test');
    // The same code cannot set again.
    const again = await put(staff.id, session.headers, first_(badgeId));
    expect(await code(again)).toBe('SETUP_CODE_INVALID');
  });

  it('a stranger learns nothing: wrong badge, wrong staff and a foreign pass are one 404 and count nothing', async () => {
    const { f, session, staff, org, badgeId, link } = await setup();
    const other = await makeUser(f);
    const theirs = await link('live', other.id);
    for (const [sid, bid] of [
      [staff.id, theirs],
      [staff.id, 'no-such-badge'],
      ['no-such-staff', badgeId],
    ] as const) {
      const res = await put(sid, session.headers, first_(bid, WRONG));
      expect(res.status).toBe(404);
      expect(await code(res)).toBe('BADGE_NOT_FOUND');
    }
    const stranger = await makeSession(f, { userId: other.id });
    const res = await put(staff.id, stranger.headers, first_(badgeId, WRONG));
    expect(await code(res)).toBe('BADGE_NOT_FOUND');
    expect(await counts(other.id, org.id)).toEqual([]);
    expect(await pinAudit(org.id)).toEqual([]);
  });

  it('a stale sign-in is STEP_UP_REQUIRED before any counter moves', async () => {
    const { session, staff, user, org, badgeId } = await setup({
      authTime: h.clock.now() - 700_000,
    });
    const res = await put(staff.id, session.headers, first_(badgeId));
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('STEP_UP_REQUIRED');
    expect(await counts(user.id, org.id)).toEqual([]);
  });

  it('a wrong code counts, locks the code at five, and then even the right code is 429', async () => {
    const { session, staff, user, org, badgeId } = await setup();
    for (let i = 0; i < 5; i++) {
      const res = await put(staff.id, session.headers, first_(badgeId, WRONG));
      expect(res.status).toBe(403);
      expect(await code(res)).toBe('SETUP_CODE_INVALID');
    }
    const c = await counts(user.id, org.id);
    expect(c.find((r) => r.key.startsWith('scan:bsetup:'))?.count).toBe(5);
    const locked = await put(staff.id, session.headers, first_(badgeId));
    expect(locked.status).toBe(429);
    expect(await code(locked)).toBe('PIN_LOCKED');
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await staffRow(staff.id))?.h).toBeNull();
  });

  it('an expired code is decided before the compare: a wrong code reads expired too', async () => {
    const { session, staff, badgeId, issue } = await setup();
    await issue(badgeId, GOOD, 500);
    h.clock.advance(1000);
    const res = await put(staff.id, session.headers, first_(badgeId, WRONG));
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('SETUP_CODE_EXPIRED');
  });

  it('a link with no code, and a retired MAC root, are refused without a 500', async () => {
    const none = await setup({ code: false });
    const res = await put(none.staff.id, none.session.headers, first_(none.badgeId));
    expect(await code(res)).toBe('SETUP_CODE_INVALID');
    const { session, staff, badgeId } = await setup();
    await run(h.env.DB, 'UPDATE scan_staff_badges SET setup_mac_version = 9999 WHERE id = ?', [
      badgeId,
    ]);
    const retired = await put(staff.id, session.headers, first_(badgeId));
    expect(retired.status).toBe(403);
    expect(await code(retired)).toBe('SETUP_CODE_EXPIRED');
  });

  it('is dead once a PIN exists or when it is older than the last PIN change', async () => {
    const a = await setup();
    await run(
      h.env.DB,
      "UPDATE scan_staff SET badge_pin_hash = 'x', badge_pin_set_at = 1, badge_pin_mac_version = 1 WHERE id = ?",
      [a.staff.id],
    );
    await a.issue(a.badgeId);
    expect(await code(await put(a.staff.id, a.session.headers, first_(a.badgeId)))).toBe(
      'SETUP_CODE_INVALID',
    );
    const b = await setup();
    await run(h.env.DB, 'UPDATE scan_staff SET badge_pin_changed_at = ? WHERE id = ?', [
      h.clock.now(),
      b.staff.id,
    ]);
    expect(await code(await put(b.staff.id, b.session.headers, first_(b.badgeId)))).toBe(
      'SETUP_CODE_INVALID',
    );
  });

  it('refuses a PIN equal to the staff PIN after the code matched, and gives the code count back', async () => {
    const { session, staff, user, org, badgeId } = await setup();
    const res = await put(staff.id, session.headers, first_(badgeId, GOOD, STAFF_PIN));
    expect(res.status).toBe(400);
    expect(await code(res)).toBe('PIN_WEAK');
    expect((await staffRow(staff.id))?.h).toBeNull();
    expect(
      (await counts(user.id, org.id)).find((r) => r.key.startsWith('scan:bsetup:'))?.count,
    ).toBe(0);
  });

  it('two racing first sets: one wins, nothing is written twice', async () => {
    const { session, staff, org, badgeId } = await setup();
    const results = await Promise.all([
      put(staff.id, session.headers, first_(badgeId, GOOD, '482913')),
      put(staff.id, session.headers, first_(badgeId, GOOD, '715204')),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await pinAudit(org.id)).toHaveLength(1);
  });

  it('a Test badge runs a dry run on its own code and writes, mails and verifies nothing Live', async () => {
    const { session, staff, org, user, link, issue } = await setup({ code: false });
    const testId = await link('test');
    // Even with a Live PIN present the Test badge never reads it.
    await run(
      h.env.DB,
      "UPDATE scan_staff SET badge_pin_hash = 'x', badge_pin_set_at = 1, badge_pin_mac_version = 1 WHERE id = ?",
      [staff.id],
    );
    await issue(testId);
    const before = await staffRow(staff.id);
    const res = await put(staff.id, session.headers, first_(testId, GOOD, STAFF_PIN));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, dryRun: true });
    expect(await staffRow(staff.id)).toEqual(before);
    expect(await pinAudit(org.id)).toEqual([]);
    expect(mail).toHaveLength(0);
    const wrong = await put(staff.id, session.headers, first_(testId, WRONG));
    expect(await code(wrong)).toBe('SETUP_CODE_INVALID');
    expect((await counts(user.id, org.id)).length).toBeGreaterThan(0);
  });
});

describe('GET /me/badges: onboarding', () => {
  const mine = (headers: Record<string, string>) => h.call('/api/v1/me/badges', { headers });

  it('says the first unmet step, the code expiry and the mode, from the server', async () => {
    const { session, staff, badgeId } = await setup();
    type Items = { items: { mode: string; onboarding: Record<string, unknown> }[] };
    let body = (await (await mine(session.headers)).json()) as Items;
    expect(body.items[0]?.mode).toBe('live');
    expect(body.items[0]?.onboarding).toMatchObject({ next: 'pin', hasTag: false });
    expect(typeof body.items[0]?.onboarding.setupCodeExpiresAt).toBe('number');
    await put(staff.id, session.headers, first_(badgeId));
    body = (await (await mine(session.headers)).json()) as Items;
    expect(body.items[0]?.onboarding).toMatchObject({ next: 'wallet', setupCodeExpiresAt: null });
  });
});

describe('POST /me/badges/{staffId}/not-me', () => {
  const post = (staffId: string, headers: Record<string, string>, body: unknown) =>
    h.call(`/api/v1/me/badges/${staffId}/not-me`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('audits, tells the admins, leaves the PIN, and reports once a day', async () => {
    const { f, session, staff, org, badgeId } = await setup();
    const admin = await makeUser(f, { primaryEmail: 'boss@org.test' });
    await grantScanMembership(f, org.id, admin.id);
    await put(staff.id, session.headers, first_(badgeId));
    mail.length = 0;
    const before = await staffRow(staff.id);
    const res = await post(staff.id, session.headers, { badgeId });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await staffRow(staff.id)).toEqual(before);
    expect(mail.map((m) => m.to)).toEqual(['boss@org.test']);
    await post(staff.id, session.headers, { badgeId });
    const audit = await all(
      h.env.DB,
      "SELECT id FROM audit_log WHERE action = 'scan_staff.badge_pin_not_me' AND org_id = ?",
      [org.id],
    );
    expect(audit).toHaveLength(1);
    expect(mail).toHaveLength(1);
  });

  it("is a 404 for someone else's badge and writes nothing", async () => {
    const { f, staff, org, badgeId } = await setup();
    const stranger = await makeSession(f, { userId: (await makeUser(f)).id });
    const res = await post(staff.id, stranger.headers, { badgeId });
    expect(res.status).toBe(404);
    const audit = await all(
      h.env.DB,
      "SELECT id FROM audit_log WHERE action = 'scan_staff.badge_pin_not_me' AND org_id = ?",
      [org.id],
    );
    expect(audit).toEqual([]);
  });
});
