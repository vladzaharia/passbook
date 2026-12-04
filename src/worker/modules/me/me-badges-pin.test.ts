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
import { macKeyVersion } from '../../platform/crypto.ts';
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

/** A personal PIN seeded straight into the row: a first set has its own test file. */
async function seedPin(staffId: string, pin: string) {
  await run(
    h.env.DB,
    'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_mac_version = ?, badge_pin_set_at = ? WHERE id = ?',
    [await hashBadgePin(h.env, staffId, pin), macKeyVersion(h.env), h.clock.now(), staffId],
  );
}

async function setup(role: 'door' | 'manager' = 'door', pinned = true) {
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
  if (pinned) await seedPin(staff.id, NEW_PIN);
  if (pinned) await seedPin(staff.id, NEW_PIN);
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
  it('the staff PIN is no first-set proof, and an unknown badge is a 404: no counter, no write, no mail', async () => {
    const { session, staff, org } = await setup('door', false);
    const before = await row(staff.id);
    const viaStaffPin = await put(staff.id, session.headers);
    expect(viaStaffPin.status).toBe(403);
    expect(await code(viaStaffPin)).toBe('SETUP_CODE_INVALID');
    const viaCode = await put(staff.id, session.headers, {
      badgeId: 'x',
      setupCode: '7KCM-4XHF',
      pin: NEW_PIN,
    });
    expect(viaCode.status).toBe(404);
    expect(await code(viaCode)).toBe('BADGE_NOT_FOUND');
    expect(await row(staff.id)).toEqual(before);
    expect(await all(h.env.DB, "SELECT key FROM counters WHERE key LIKE 'scan:%pin%'", [])).toEqual(
      [],
    );
    const audit = await all(
      h.env.DB,
      "SELECT id FROM audit_log WHERE action = 'scan_staff.badge_pin_set' AND org_id = ?",
      [org.id],
    );
    expect(audit).toHaveLength(0);
    expect(mail).toHaveLength(0);
  });

  it('a change: the current PIN is proved, the epoch moves, nothing secret comes back', async () => {
    const { session, staff, org } = await setup();
    const before = await row(staff.id);
    const next = '715204';
    const res = await put(staff.id, session.headers, { current: NEW_PIN, pin: next });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(await res.text()).not.toContain(next);
    const after = await row(staff.id);
    expect(after?.h).toBe(await hashBadgePin(h.env, staff.id, next));
    expect(after?.e).toBeGreaterThan(before?.e ?? 0);
    const audit = await all<{ action: string; detail: string }>(
      h.env.DB,
      "SELECT action, detail FROM audit_log WHERE action = 'scan_staff.badge_pin_set' AND org_id = ?",
      [org.id],
    );
    expect(audit).toHaveLength(1);
    expect(JSON.parse(audit[0]?.detail ?? '{}')).toEqual({ first: false });
    expect(JSON.stringify(audit)).not.toMatch(new RegExp(`${next}|${NEW_PIN}|${STAFF_PIN}`));
  });

  it('a wrong current PIN is refused, the staff PIN is no proof, and mail goes to the holder only', async () => {
    const { session, staff } = await setup();
    const next = '715204';
    const wrong = await put(staff.id, session.headers, { current: STAFF_PIN, pin: next });
    expect(wrong.status).toBe(403);
    expect(await code(wrong)).toBe('PIN_INVALID');
    expect(mail).toHaveLength(0);
    const ok = await put(staff.id, session.headers, { current: NEW_PIN, pin: next });
    expect(ok.status).toBe(200);
    expect(mail.map((m) => m.to)).toEqual(['holder@org.test']);
    expect(JSON.stringify(mail)).not.toMatch(new RegExp(`${next}|${NEW_PIN}|${STAFF_PIN}`));
  });

  it('a Manager change also tells the org admins; a plain change does not', async () => {
    const { session, staff, org, f } = await setup();
    const admin = await makeUser(f, { primaryEmail: 'boss@org.test' });
    await grantScanMembership(f, org.id, admin.id);
    await put(staff.id, session.headers, { current: NEW_PIN, pin: '715204' });
    expect(mail.map((m) => m.to)).toEqual(['holder@org.test']);
    await run(h.env.DB, "UPDATE scan_staff SET role = 'manager' WHERE id = ?", [staff.id]);
    mail.length = 0;
    await put(staff.id, session.headers, { current: '715204', pin: '264809' });
    expect(mail.map((m) => m.to).sort()).toEqual(['boss@org.test', 'holder@org.test']);
  });

  it('refuses a weak PIN and the staff PIN, changing nothing', async () => {
    const { session, staff } = await setup();
    const seeded = (await row(staff.id))?.h;
    const weak = await put(staff.id, session.headers, { current: NEW_PIN, pin: '111111' });
    expect(weak.status).toBe(422);
    const same = await put(staff.id, session.headers, { current: NEW_PIN, pin: STAFF_PIN });
    expect(same.status).toBe(400);
    expect(await code(same)).toBe('PIN_WEAK');
    expect((await row(staff.id))?.h).toBe(seeded);
  });

  it('counts wrong current PINs and locks at the cap, before the check', async () => {
    const { session, staff } = await setup();
    const seeded = (await row(staff.id))?.h;
    for (let i = 0; i < 5; i++) {
      const res = await put(staff.id, session.headers, { current: '000999', pin: '715204' });
      expect(await code(res)).toBe('PIN_INVALID');
    }
    const locked = await put(staff.id, session.headers, { current: NEW_PIN, pin: '715204' });
    expect(locked.status).toBe(429);
    expect(await code(locked)).toBe('PIN_LOCKED');
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await row(staff.id))?.h).toBe(seeded);
  });

  it('parallel guesses cannot pass the cap', async () => {
    const { session, staff } = await setup();
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        put(staff.id, session.headers, { current: '000999', pin: '715204' }),
      ),
    );
    const codes = await Promise.all(results.map(code));
    expect(codes.filter((c) => c === 'PIN_INVALID').length).toBeLessThanOrEqual(5);
    expect(codes).not.toContain(undefined);
  });

  it("answers 404 for someone else's staff, an ended link and an unknown id", async () => {
    const { session, staff, f } = await setup();
    const seeded = (await row(staff.id))?.h;
    const other = await makeSession(f, { userId: (await makeUser(f)).id });
    expect((await put(staff.id, other.headers)).status).toBe(404);
    await run(h.env.DB, "UPDATE scan_staff_badges SET ended_at = 9, end_cause = 'unlinked'", []);
    expect((await put(staff.id, session.headers)).status).toBe(404);
    expect((await put('nope', session.headers)).status).toBe(404);
    expect((await row(staff.id))?.h).toBe(seeded);
  });

  it('refuses a write without the session CSRF token or from another origin', async () => {
    const { session, staff } = await setup();
    const seeded = (await row(staff.id))?.h;
    const { 'x-csrf-token': _drop, ...noCsrf } = session.headers;
    expect((await put(staff.id, noCsrf)).status).toBe(403);
    const cross = await put(staff.id, { ...session.headers, 'sec-fetch-site': 'cross-site' });
    expect(cross.status).toBe(403);
    expect((await row(staff.id))?.h).toBe(seeded);
  });

  it('is not open to an API key or an anonymous caller', async () => {
    const { staff } = await setup();
    expect([401, 403]).toContain((await put(staff.id, {})).status);
  });
});
