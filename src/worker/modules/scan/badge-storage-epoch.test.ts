import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { BADGE_END_CAUSES } from '../../../shared/contracts/scan-badges.ts';
import { run } from '../../platform/db.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { endStaffBadge, linkStaffBadge } from './repo-staff-badges.ts';
import { staffSessionFixture } from './staff-session-test-fixtures.ts';
import { startScanCredentialTransfer } from './test-kit.ts';

let t: BadgeKit;
beforeAll(async () => {
  t = await badgeKit();
});

/** Runs `change` and returns how far the epoch of the target, a same-org bystander and another org's staff moved. */
async function deltas(change: (target: string, passId: string) => Promise<unknown>) {
  const target = await t.kit.staff('door');
  const bystander = await t.kit.staff('desk');
  const foreign = await t.foreignStaff();
  const pass = await t.pass();
  const ids = [target.id, bystander.id, foreign.id];
  const before = await Promise.all(ids.map(t.epoch));
  await change(target.id, pass.id);
  const after = await Promise.all(ids.map(t.epoch));
  const [self, same, other] = after.map((e, i) => e - (before[i] ?? 0));
  return { self, same, other };
}
const sql = (statement: string, ...params: (string | number | null)[]) =>
  run(t.db, statement, params);

describe('link epochs', () => {
  it('a link insert moves only that person by one', async () => {
    expect(await deltas((s, p) => t.link(s, p))).toEqual({ self: 1, same: 0, other: 0 });
  });

  it.each(BADGE_END_CAUSES)('a link ended as %s moves only that person by one', async (cause) => {
    const out = await deltas(async (s, p) => {
      await t.link(s, p);
      const [row] = await t.badgeRows('pass_id = ?', [p]);
      const mark = await t.epoch(s);
      expect(await endStaffBadge(t.db, t.kit.org.id, { id: row?.id ?? '', cause, now: 5 })).toBe(
        true,
      );
      expect(await t.epoch(s)).toBe(mark + 1);
    });
    expect(out).toEqual({ self: 2, same: 0, other: 0 });
  });

  it('ending an already ended link moves nothing', async () => {
    const out = await deltas(async (s, p) => {
      await t.link(s, p);
      const [row] = await t.badgeRows('pass_id = ?', [p]);
      await endStaffBadge(t.db, t.kit.org.id, { id: row?.id ?? '', cause: 'unlinked', now: 5 });
      const mark = await t.epoch(s);
      await endStaffBadge(t.db, t.kit.org.id, { id: row?.id ?? '', cause: 'unlinked', now: 6 });
      expect(await t.epoch(s)).toBe(mark);
    });
    expect(out.self).toBe(2);
  });

  it('a holder change ends the link and moves the person by one more', async () => {
    const out = await deltas(async (s, p) => {
      await t.link(s, p);
      await startScanCredentialTransfer(t.kit, p, {
        target: { holderEmail: 'z@example.test', ownerUserId: null },
      });
    });
    expect(out).toEqual({ self: 2, same: 0, other: 0 });
  });

  it('deleting an active link moves the person; deleting an ended one does not', async () => {
    const out = await deltas(async (s, p) => {
      await t.link(s, p);
      const mark = await t.epoch(s);
      await sql('DELETE FROM scan_staff_badges WHERE pass_id = ?', p);
      expect(await t.epoch(s)).toBe(mark + 1);
      await t.link(s, p);
      await sql(
        "UPDATE scan_staff_badges SET ended_at = 5, end_cause = 'unlinked' WHERE pass_id = ?",
        p,
      );
      const ended = await t.epoch(s);
      await sql('DELETE FROM scan_staff_badges WHERE pass_id = ?', p);
      expect(await t.epoch(s)).toBe(ended);
    });
    expect(out.self).toBe(4);
  });
});

describe('personal PIN epochs', () => {
  const setPin = (s: string) =>
    sql(
      'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = ? WHERE id = ?',
      'hash-1',
      10,
      s,
    );

  it('a PIN set moves only that person by one', async () => {
    expect(await deltas((s) => setPin(s))).toEqual({ self: 1, same: 0, other: 0 });
  });

  it('a PIN change, then a reset, move the person by one each; the same value again moves nothing', async () => {
    const out = await deltas(async (s) => {
      await setPin(s);
      await setPin(s);
      await sql(
        'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = ? WHERE id = ?',
        'hash-2',
        11,
        s,
      );
      await sql(
        'UPDATE scan_staff SET badge_pin_hash = NULL, badge_pin_set_at = NULL, badge_pin_mac_version = NULL WHERE id = ?',
        s,
      );
    });
    expect(out).toEqual({ self: 3, same: 0, other: 0 });
  });

  it('a change of the MAC version alone, or of the name, moves nothing', async () => {
    const out = await deltas(async (s) => {
      await sql('UPDATE scan_staff SET badge_pin_mac_version = 2 WHERE id = ?', s);
      await sql("UPDATE scan_staff SET name = 'Renamed' WHERE id = ?", s);
    });
    expect(out).toEqual({ self: 0, same: 0, other: 0 });
  });

  it('a role change and a PIN set in one statement still move the epoch', async () => {
    const out = await deltas((s) =>
      sql(
        "UPDATE scan_staff SET role = 'manager', badge_pin_hash = ?, badge_pin_set_at = ? WHERE id = ?",
        'hash-1',
        10,
        s,
      ),
    );
    expect(out.self).toBeGreaterThanOrEqual(1);
    expect(out).toMatchObject({ same: 0, other: 0 });
  });

  it('a role change and a link insert in one batch still move the epoch', async () => {
    const out = await deltas(async (s, p) => {
      await sql("UPDATE scan_staff SET role = 'manager' WHERE id = ?", s);
      await t.link(s, p);
    });
    expect(out).toEqual({ self: 2, same: 0, other: 0 });
  });
});

describe('badge switch epochs', () => {
  const orgScope = () => `org:${t.kit.org.id}`;
  const put = (value: string, scope = orgScope(), key = 'scan.badges.enabled') =>
    sql(
      'INSERT INTO settings (scope, key, value, updated_at) VALUES (?, ?, ?, 1) ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value',
      scope,
      key,
      value,
    );
  const drop = (scope = orgScope()) =>
    sql("DELETE FROM settings WHERE scope = ? AND key = 'scan.badges.enabled'", scope);

  it.each([
    ['switching on', 'false', 'true', 1],
    ['switching off', 'true', 'false', 1],
    ['writing the same value', 'true', 'true', 0],
  ])('%s moves every staff member of that org by %s step(s)', async (_name, from, to, step) => {
    await drop();
    await put(from);
    const out = await deltas(() => put(to));
    expect(out).toEqual({ self: step, same: step, other: 0 });
  });

  it('first writing the default (off) moves nothing; first writing on moves everyone', async () => {
    await drop();
    expect(await deltas(() => put('false'))).toEqual({ self: 0, same: 0, other: 0 });
    await drop();
    expect(await deltas(() => put('true'))).toEqual({ self: 1, same: 1, other: 0 });
  });

  it('removing the switch while on moves everyone; while off it does not', async () => {
    await drop();
    await put('true');
    expect(await deltas(() => drop())).toEqual({ self: 1, same: 1, other: 0 });
    await put('false');
    expect(await deltas(() => drop())).toEqual({ self: 0, same: 0, other: 0 });
  });

  it("another org's switch, another key, and a platform value move nobody here", async () => {
    await drop();
    const foreignScope = `org:${t.foreignOrg.id}`;
    const out = await deltas(async () => {
      await put('true', foreignScope);
      await put('true', orgScope(), 'scan.badges.other');
      await put('true', 'platform');
    });
    expect(out).toEqual({ self: 0, same: 0, other: 1 });
    await drop(foreignScope);
    await sql(
      "DELETE FROM settings WHERE key IN ('scan.badges.other') OR (scope = 'platform' AND key = 'scan.badges.enabled')",
    );
  });
});

describe('the fence', () => {
  const fixture = staffSessionFixture();
  beforeAll(fixture.setup);

  it('a sign-in made before a link insert is refused afterwards with STAFF_REQUIRED', async () => {
    const { kit, signIn, session, getSession, problem, action } = fixture;
    const staff = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk' });
    const scanner = await kit.scanner({ settings: { staffSignIn: true } });
    expect((await session(await signIn(scanner.headers, staff), staff.pin)).staff?.id).toBe(
      staff.id,
    );
    const badgePass = await kit.scanPass(fixture.deskTemplate);
    expect(
      await linkStaffBadge(kit.env.DB, kit.org.id, {
        id: kit.fx.ids.id(),
        staffId: staff.id,
        passId: badgePass.id,
        mode: 'live',
        createdByUserId: null,
        now: kit.clock.now(),
      }),
    ).toEqual({ ok: true });
    await problem(
      await action(scanner.headers, await kit.scanPass(fixture.deskTemplate)),
      403,
      'STAFF_REQUIRED',
    );
    expect((await session(await getSession(scanner.headers))).staff?.id).not.toBe(staff.id);
  });
});
