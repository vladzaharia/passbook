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

/** A personal PIN seeded straight into the row: nothing sets a first PIN until BO8. */
async function seedPin(staffId: string, pin: string) {
  await run(
    h.env.DB,
    'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_mac_version = ?, badge_pin_set_at = ? WHERE id = ?',
    [await hashBadgePin(h.env, staffId, pin), macKeyVersion(h.env), h.clock.now(), staffId],
  );
}
const NEXT_PIN = '715204';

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
  await seedPin(staff.id, NEW_PIN);
  return { f, user, session, org, staff, pass };
}

const put = (
  staffId: string,
  headers: Record<string, string>,
  body: unknown = { current: NEW_PIN, pin: NEXT_PIN },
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

const auditCount = async (staffId: string) =>
  (
    await first<{ n: number }>(
      h.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'scan_staff.badge_pin_set' AND target_id = ?",
      [staffId],
    )
  )?.n;
const count = (key: string) =>
  first<{ count: number }>(h.env.DB, 'SELECT SUM(count) AS count FROM counters WHERE key = ?', [
    key,
  ]);
const seed = (key: string, size: number, n: number) =>
  run(h.env.DB, 'INSERT INTO counters (key, window_start, count) VALUES (?, ?, ?)', [
    key,
    h.clock.now() - (h.clock.now() % size),
    n,
  ]);

/** Runs `mutate` once, right before the grant batch (the 3rd batch of a request: reserve, release, write). */
function beforeWrite(mutate: () => Promise<unknown>) {
  const real = h.env.DB;
  let n = 0;
  Object.assign(h.env, {
    DB: new Proxy(real, {
      get(t, k) {
        if (k === 'batch')
          return async (s: D1PreparedStatement[]) => {
            if (++n === 3) await mutate();
            return t.batch(s);
          };
        const v = Reflect.get(t, k);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    }),
  });
  return () => Object.assign(h.env, { DB: real });
}

describe('portal badge PIN: attempt budgets', () => {
  it('a change counts on the badge keys, not the staff-PIN keys', async () => {
    const { session, staff, org } = await setup();
    await put(staff.id, session.headers, { current: '000999', pin: NEXT_PIN });
    expect((await count(`scan:bpin:${org.id}:portal:${staff.id}`))?.count).toBe(1);
    expect((await count(`scan:pin:portal:${staff.id}`))?.count ?? 0).toBe(0);
  });

  it('a user is capped at 6 attempts an hour across badges, counting nothing when refused', async () => {
    const { session, staff, user } = await setup();
    const seeded = (await row(staff.id))?.h;
    await seed(`scan:bpin-user:${user.id}`, 60 * 60_000, 6);
    const res = await put(staff.id, session.headers);
    expect(res.status).toBe(429);
    expect((await count(`scan:pin:portal:${staff.id}`))?.count ?? 0).toBe(0);
    expect((await row(staff.id))?.h).toBe(seeded);
  });

  it('parallel guesses over two badges of one user stay within the user cap', async () => {
    const a = await setup();
    const f = a.f;
    const staffB = await makeScanStaff(f, { orgId: a.org.id, role: 'door', pin: '624913' });
    const passB = await makePass(f, {
      orgId: a.org.id,
      template: makeTemplate({ id: 'tpl-bp-b' }).resolved,
      ownerUserId: a.user.id,
      holderEmail: 'holder@org.test',
    });
    await run(
      h.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
      [f.ids.id(), a.org.id, staffB.id, passB.id, h.clock.now()],
    );
    await seedPin(staffB.id, NEW_PIN);
    const calls = Array.from({ length: 12 }, (_, i) =>
      put((i % 2 ? staffB : a.staff).id, a.session.headers, { current: '000999', pin: NEXT_PIN }),
    );
    const codes = await Promise.all((await Promise.all(calls)).map(code));
    expect(codes.filter((c) => c === 'PIN_INVALID').length).toBeLessThanOrEqual(6);
    expect(codes.filter((c) => c === 'PIN_LOCKED').length).toBeGreaterThanOrEqual(6);
  });
});

describe('portal badge PIN: Test-mode badges', () => {
  it('answers 409 BADGE_TEST_MODE before any compare, and counts, saves, bumps and mails nothing', async () => {
    const { f, user, session, org, staff } = await setup();
    const testPass = await makePass(f, {
      orgId: org.id,
      template: makeTemplate({ id: 'tpl-test-badge' }).resolved,
      ownerUserId: user.id,
      mode: 'test',
      holderEmail: 'holder@org.test',
    });
    await run(
      h.env.DB,
      "UPDATE scan_staff_badges SET ended_at = 1, end_cause = 'unlinked' WHERE staff_id = ?",
      [staff.id],
    );
    await run(
      h.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, 'test', NULL, ?)`,
      [f.ids.id(), org.id, staff.id, testPass.id, h.clock.now()],
    );
    const before = await row(staff.id);
    const wrong = await put(staff.id, session.headers, { current: '000999', pin: NEXT_PIN });
    expect(await code(wrong)).toBe('BADGE_TEST_MODE');
    const res = await put(staff.id, session.headers);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('BADGE_TEST_MODE');
    expect(
      await all(
        h.env.DB,
        "SELECT key FROM counters WHERE key LIKE '%pin%' AND (key LIKE ? OR key LIKE ?)",
        [`%${staff.id}%`, `%${user.id}%`],
      ),
    ).toEqual([]);
    expect(await row(staff.id)).toEqual(before);
    expect(await auditCount(staff.id)).toBe(0);
    expect(mail).toHaveLength(0);
  });
});

describe('portal badge PIN: a newer Test link beside a Live one', () => {
  it('still uses the Live badge, and the Live PIN stays set', async () => {
    const { f, user, session, org, staff } = await setup();
    const testPass = await makePass(f, {
      orgId: org.id,
      template: makeTemplate({ id: 'tpl-newer-test' }).resolved,
      ownerUserId: user.id,
      mode: 'test',
    });
    await run(
      h.env.DB,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, 'test', NULL, ?)`,
      [f.ids.id(), org.id, staff.id, testPass.id, h.clock.now() + 5000],
    );
    const set = (await row(staff.id))?.h;
    expect(set).not.toBeNull();
    const res = await put(staff.id, session.headers, { current: NEW_PIN, pin: NEXT_PIN });
    expect(res.status).toBe(200);
    expect((await row(staff.id))?.h).not.toBe(set);
  });
});

describe('portal badge PIN: the write re-checks', () => {
  it('refuses a voided pass at read time', async () => {
    const { session, staff, pass } = await setup();
    await run(h.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [pass.id]);
    expect((await put(staff.id, session.headers)).status).toBe(404);
  });

  it('refuses a pass voided between the read and the write', async () => {
    const { session, staff, pass } = await setup();
    const seeded = (await row(staff.id))?.h;
    const restore = beforeWrite(() =>
      run(h.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [pass.id]),
    );
    const res = await put(staff.id, session.headers);
    restore();
    expect(res.status).toBe(409);
    expect((await row(staff.id))?.h).toBe(seeded);
  });

  it('refuses staff disabled between the read and the write', async () => {
    const { session, staff } = await setup();
    const seeded = (await row(staff.id))?.h;
    const restore = beforeWrite(() =>
      run(h.env.DB, 'UPDATE scan_staff SET disabled_at = 1 WHERE id = ?', [staff.id]),
    );
    const res = await put(staff.id, session.headers);
    restore();
    expect(res.status).toBe(409);
    expect(await auditCount(staff.id)).toBe(0);
    expect((await row(staff.id))?.h).toBe(seeded);
  });

  it('refuses a change when the hash moved after it was verified', async () => {
    const { session, staff } = await setup();
    const restore = beforeWrite(() =>
      run(h.env.DB, "UPDATE scan_staff SET badge_pin_hash = 'moved' WHERE id = ?", [staff.id]),
    );
    const res = await put(staff.id, session.headers, { current: NEW_PIN, pin: NEXT_PIN });
    restore();
    expect(res.status).toBe(409);
    expect((await row(staff.id))?.h).toBe('moved');
    expect(await auditCount(staff.id)).toBe(0);
  });
});
