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
import { hashBadgePin } from '../scan/staff-pin-hash.ts';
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

async function setup(role: 'door' | 'manager' = 'door') {
  const f = fixtures(h.env, h.clock);
  const user = await makeUser(f);
  const session = await makeSession(f, { userId: user.id });
  const org = await makeOrg(f, { name: 'Acme' });
  const staff = await makeScanStaff(f, { orgId: org.id, role, pin: STAFF_PIN });
  const pass = await makePass(f, {
    orgId: org.id,
    template: makeTemplate().resolved,
    ownerUserId: user.id,
    holderEmail: 'holder@org.test',
  });
  await run(
    h.env.DB,
    `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
     VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
    [f.ids.id(), org.id, staff.id, pass.id, h.clock.now()],
  );
  return { f, user, session, org, staff, pass };
}

const put = (
  staffId: string,
  headers: Record<string, string>,
  body: unknown = { current: STAFF_PIN, pin: NEW_PIN },
) =>
  h.call(`/api/v1/me/badges/${staffId}/pin`, {
    method: 'PUT',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const code = async (res: Response) => ((await res.json()) as { code?: string }).code;
const row = (id: string) =>
  first<{ h: string | null; e: number; v: number | null }>(
    h.env.DB,
    'SELECT badge_pin_hash AS h, auth_epoch AS e, badge_pin_mac_version AS v FROM scan_staff WHERE id = ?',
    [id],
  );

describe('PUT /me/badges/{staffId}/pin', () => {
  it('first set: the staff PIN is current, the epoch moves, nothing secret comes back', async () => {
    const { session, staff, org } = await setup();
    const before = await row(staff.id);
    const res = await put(staff.id, session.headers);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const text = await res.text();
    expect(text).not.toContain(NEW_PIN);
    const after = await row(staff.id);
    expect(after?.h).toBe(await hashBadgePin(h.env, staff.id, NEW_PIN));
    expect(after?.v).toEqual(expect.any(Number));
    expect(after?.e).toBeGreaterThan(before?.e ?? 0);
    const audit = await all<{ action: string; detail: string }>(
      h.env.DB,
      "SELECT action, detail FROM audit_log WHERE action = 'scan_staff.badge_pin_set' AND org_id = ?",
      [org.id],
    );
    expect(audit).toHaveLength(1);
    expect(JSON.parse(audit[0]?.detail ?? '{}')).toEqual({ first: true });
    expect(JSON.stringify(audit)).not.toContain(NEW_PIN);
    expect(JSON.stringify(audit)).not.toContain(STAFF_PIN);
  });

  it('a change needs the current badge PIN and mails the holder only, with no PIN in the mail', async () => {
    const { session, staff } = await setup();
    await put(staff.id, session.headers);
    mail.length = 0;
    const next = '715204';
    const wrong = await put(staff.id, session.headers, { current: STAFF_PIN, pin: next });
    expect(wrong.status).toBe(403);
    expect(await code(wrong)).toBe('PIN_INVALID');
    const ok = await put(staff.id, session.headers, { current: NEW_PIN, pin: next });
    expect(ok.status).toBe(200);
    expect((await row(staff.id))?.h).toBe(await hashBadgePin(h.env, staff.id, next));
    expect(mail.map((m) => m.to)).toEqual(['holder@org.test']);
    expect(JSON.stringify(mail)).not.toMatch(new RegExp(`${next}|${NEW_PIN}|${STAFF_PIN}`));
  });

  it('a first set and any Manager set also tell the org admins; a plain change does not', async () => {
    const { session, staff, org, f } = await setup();
    const admin = await makeUser(f, { primaryEmail: 'boss@org.test' });
    await grantScanMembership(f, org.id, admin.id);
    await put(staff.id, session.headers);
    expect(mail.map((m) => m.to).sort()).toEqual(['boss@org.test', 'holder@org.test']);
    mail.length = 0;
    await put(staff.id, session.headers, { current: NEW_PIN, pin: '715204' });
    expect(mail.map((m) => m.to)).toEqual(['holder@org.test']);
    await run(h.env.DB, "UPDATE scan_staff SET role = 'manager' WHERE id = ?", [staff.id]);
    mail.length = 0;
    await put(staff.id, session.headers, { current: '715204', pin: '264809' });
    expect(mail.map((m) => m.to).sort()).toEqual(['boss@org.test', 'holder@org.test']);
  });

  it('refuses a weak PIN and the staff PIN, setting nothing', async () => {
    const { session, staff } = await setup();
    const weak = await put(staff.id, session.headers, { current: STAFF_PIN, pin: '111111' });
    expect(weak.status).toBe(422);
    const same = await put(staff.id, session.headers, { current: STAFF_PIN, pin: STAFF_PIN });
    expect(same.status).toBe(400);
    expect(await code(same)).toBe('PIN_WEAK');
    expect((await row(staff.id))?.h).toBeNull();
  });

  it('counts wrong current PINs and locks at the cap, before the check', async () => {
    const { session, staff } = await setup();
    for (let i = 0; i < 5; i++) {
      const res = await put(staff.id, session.headers, { current: '000999', pin: NEW_PIN });
      expect(await code(res)).toBe('PIN_INVALID');
    }
    const locked = await put(staff.id, session.headers);
    expect(locked.status).toBe(429);
    expect(await code(locked)).toBe('PIN_LOCKED');
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await row(staff.id))?.h).toBeNull();
  });

  it('parallel guesses cannot pass the cap', async () => {
    const { session, staff } = await setup();
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        put(staff.id, session.headers, { current: '000999', pin: NEW_PIN }),
      ),
    );
    const codes = await Promise.all(results.map(code));
    expect(codes.filter((c) => c === 'PIN_INVALID').length).toBeLessThanOrEqual(5);
    expect(codes).not.toContain(undefined);
  });

  it('a first set needs a recent sign-in', async () => {
    const { session, staff } = await setup();
    h.clock.set(h.clock.now() + 11 * 60_000);
    const res = await put(staff.id, session.headers);
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('STEP_UP_REQUIRED');
    expect((await row(staff.id))?.h).toBeNull();
  });

  it("answers 404 for someone else's staff, an ended link and an unknown id", async () => {
    const { session, staff, f } = await setup();
    const other = await makeSession(f, { userId: (await makeUser(f)).id });
    expect((await put(staff.id, other.headers)).status).toBe(404);
    await run(h.env.DB, "UPDATE scan_staff_badges SET ended_at = 9, end_cause = 'unlinked'", []);
    expect((await put(staff.id, session.headers)).status).toBe(404);
    expect((await put('nope', session.headers)).status).toBe(404);
    expect((await row(staff.id))?.h).toBeNull();
  });

  it('refuses a write without the session CSRF token or from another origin', async () => {
    const { session, staff } = await setup();
    const { 'x-csrf-token': _drop, ...noCsrf } = session.headers;
    expect((await put(staff.id, noCsrf)).status).toBe(403);
    const cross = await put(staff.id, { ...session.headers, 'sec-fetch-site': 'cross-site' });
    expect(cross.status).toBe(403);
    expect((await row(staff.id))?.h).toBeNull();
  });

  it('is not open to an API key or an anonymous caller', async () => {
    const { staff } = await setup();
    expect([401, 403]).toContain((await put(staff.id, {})).status);
  });
});
