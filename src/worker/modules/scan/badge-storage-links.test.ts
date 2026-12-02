import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { createBadgeChallenge } from './repo-badge-challenges.ts';
import { getBadgePin } from './repo-badge-pin.ts';
import {
  countActiveBadges,
  findActiveBadgeByPass,
  findStaffBadge,
  listStaffBadges,
} from './repo-staff-badges.ts';

let t: BadgeKit;
beforeAll(async () => {
  t = await badgeKit();
});
const end = (id: string, cause: 'unlinked' | 'staff_removed' = 'unlinked') =>
  t.end(id, cause, t.kit.clock.now() + 1);

describe('one active link per pass', () => {
  it('refuses a second link on the same pass, whoever asks, and keeps one row', async () => {
    const [a, b] = [await t.kit.staff('door'), await t.kit.staff('desk')];
    const pass = await t.pass();
    expect(await t.link(a.id, pass.id)).toEqual({ ok: true });
    expect(await t.link(b.id, pass.id)).toEqual({ ok: false, refusal: 'pass_linked' });
    expect(await t.link(a.id, pass.id)).toEqual({ ok: false, refusal: 'pass_linked' });
    expect(await t.badgeRows('pass_id = ?', [pass.id])).toMatchObject([{ staff_id: a.id }]);
    expect(await t.countOf('scan_staff_badges', 'staff_id = ?', [b.id])).toBe(0);
  });

  it('allows the pass again once the first link ended, and keeps both rows', async () => {
    const [a, b] = [await t.kit.staff('door'), await t.kit.staff('desk')];
    const pass = await t.pass();
    await t.link(a.id, pass.id);
    const first = await findActiveBadgeByPass(t.db, t.kit.org.id, pass.id, 'live');
    expect(await end(first?.id ?? '')).toBe(true);
    expect(await t.link(b.id, pass.id)).toEqual({ ok: true });
    const rows = await t.badgeRows('pass_id = ?', [pass.id]);
    expect(rows.map((r) => [r.staff_id, r.end_cause])).toEqual(
      expect.arrayContaining([
        [a.id, 'unlinked'],
        [b.id, null],
      ]),
    );
    expect(rows).toHaveLength(2);
  });
});

describe('at most 3 active links per staff member', () => {
  it('refuses the 4th, then allows one after an end, and does not count other people', async () => {
    const staff = await t.kit.staff('door');
    const passes = [await t.pass(), await t.pass(), await t.pass(), await t.pass()];
    for (const p of passes.slice(0, 3)) expect(await t.link(staff.id, p.id)).toEqual({ ok: true });
    const before = await t.countOf('scan_staff_badges', 'staff_id = ?', [staff.id]);
    expect(await t.link(staff.id, passes[3]?.id ?? '')).toEqual({
      ok: false,
      refusal: 'staff_limit',
    });
    expect(await t.countOf('scan_staff_badges', 'staff_id = ?', [staff.id])).toBe(before);
    const other = await t.kit.staff('desk');
    expect(await t.link(other.id, passes[3]?.id ?? '')).toEqual({ ok: true });
    const [active] = await listStaffBadges(t.db, t.kit.org.id, staff.id);
    expect(await end(active?.id ?? '')).toBe(true);
    const spare = await t.pass();
    expect(await t.link(staff.id, spare.id)).toEqual({ ok: true });
    expect(await countActiveBadges(t.db, t.kit.org.id, staff.id)).toBe(3);
  });
});

describe('org and mode consistency', () => {
  it.each(['staff from another org', 'pass from another org', 'link filed under another org'])(
    'refuses a %s and writes nothing',
    async (name) => {
      const staff = await t.kit.staff('door');
      const pass = await t.pass();
      const foreignPass = await t.foreignPass();
      const foreignStaff = await t.foreignStaff();
      const [staffId, passId, options] = {
        'staff from another org': [foreignStaff.id, pass.id, {}],
        'pass from another org': [staff.id, foreignPass.id, {}],
        'link filed under another org': [staff.id, pass.id, { orgId: t.foreignOrg.id }],
      }[name] as [string, string, { orgId?: string }];
      const before = await t.countOf('scan_staff_badges');
      const marks = await t.marks(staff.id);
      expect(await t.link(staffId, passId, options)).toEqual({ ok: false, refusal: 'not_in_org' });
      expect(await t.countOf('scan_staff_badges')).toBe(before);
      expect(await t.marks(staff.id)).toEqual(marks);
    },
  );

  it.each([
    ['live', 'test'],
    ['test', 'live'],
  ] as const)('refuses a %s pass linked as %s', async (passMode, linkMode) => {
    const staff = await t.kit.staff('door');
    const pass = await t.pass({ mode: passMode });
    expect(await t.link(staff.id, pass.id, { mode: linkMode })).toEqual({
      ok: false,
      refusal: 'not_in_org',
    });
    expect(await t.badgeRows('pass_id = ?', [pass.id])).toEqual([]);
    expect(await t.link(staff.id, pass.id, { mode: passMode })).toEqual({ ok: true });
  });
});

describe("another org's ids never resolve", () => {
  it('every repo function returns nothing and changes nothing', async () => {
    const staff = await t.kit.staff('door');
    const pass = await t.pass();
    await t.link(staff.id, pass.id);
    const [badge] = await listStaffBadges(t.db, t.kit.org.id, staff.id);
    const scanner = await t.kit.scanner();
    await createBadgeChallenge(t.db, t.kit.org.id, {
      id: 'x-org-challenge',
      scannerId: scanner.id,
      staffId: staff.id,
      badgeId: badge?.id ?? null,
      purpose: 'sign_in',
      factor: 'static',
      now: t.kit.clock.now(),
      ttlMs: 60_000,
    });
    const foreign = t.foreignOrg.id;
    const marks = await t.marks(staff.id);

    expect(await listStaffBadges(t.db, foreign, staff.id, { includeEnded: true })).toEqual([]);
    expect(await findActiveBadgeByPass(t.db, foreign, pass.id, 'live')).toBeNull();
    expect(await findStaffBadge(t.db, foreign, badge?.id ?? '')).toBeNull();
    expect(await countActiveBadges(t.db, foreign, staff.id)).toBe(0);
    expect(await getBadgePin(t.db, foreign, staff.id)).toBeNull();
    const foreignStaff = await t.foreignStaff();
    const foreignPass = await t.foreignPass();
    expect(await t.link(foreignStaff.id, foreignPass.id, { orgId: foreign })).toEqual({ ok: true });
    const foreignRows = await t.badgeRows('staff_id = ?', [foreignStaff.id]);
    expect(await t.end(foreignRows[0]?.id ?? '', 'unlinked', 5)).toBe(false);
    expect(await t.endAll(foreignStaff.id, 'unlinked', 5)).toBe(0);
    expect(await t.badgeRows('staff_id = ?', [foreignStaff.id])).toEqual(foreignRows);
    expect(await t.badgeRows('staff_id = ?', [staff.id])).toHaveLength(1);
    expect(await t.marks(staff.id)).toEqual(marks);
    expect(await t.countOf('scan_badge_challenges', 'id = ?', ['x-org-challenge'])).toBe(1);
  });
});

describe('cascade', () => {
  it('deleting the pass removes its link and challenge, and ends the staff bindings', async () => {
    const staff = await t.kit.staff('door');
    const pass = await t.pass();
    await t.link(staff.id, pass.id);
    const [badge] = await listStaffBadges(t.db, t.kit.org.id, staff.id);
    const scanner = await t.kit.scanner();
    await createBadgeChallenge(t.db, t.kit.org.id, {
      id: `by-badge-${badge?.id}`,
      scannerId: scanner.id,
      staffId: staff.id,
      badgeId: badge?.id ?? null,
      purpose: 'step_up',
      factor: 'static',
      now: t.kit.clock.now(),
      ttlMs: 60_000,
    });
    const before = await t.marks(staff.id);
    await run(t.db, 'DELETE FROM passes WHERE id = ?', [pass.id]);
    expect(await t.badgeRows('pass_id = ?', [pass.id])).toEqual([]);
    expect(await t.countOf('scan_badge_challenges', 'badge_id = ?', [badge?.id ?? ''])).toBe(0);
    expect((await t.marks(staff.id)).epoch).toBe(before.epoch + 1);
  });

  it('deleting the staff member removes links, challenges and the PIN state, not other staff', async () => {
    const [gone, kept] = [await t.kit.staff('door'), await t.kit.staff('desk')];
    const [p1, p2, p3] = [await t.pass(), await t.pass(), await t.pass()];
    await t.link(gone.id, p1.id);
    await t.link(gone.id, p2.id);
    await t.link(kept.id, p3.id);
    await run(
      t.db,
      'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = 1 WHERE id IN (?, ?)',
      ['h', gone.id, kept.id],
    );
    const scanner = await t.kit.scanner();
    for (const [id, staffId] of [
      ['ch-gone', gone.id],
      ['ch-kept', kept.id],
    ] as const)
      await createBadgeChallenge(t.db, t.kit.org.id, {
        id,
        scannerId: scanner.id,
        staffId,
        badgeId: null,
        purpose: 'sign_in',
        factor: null,
        now: t.kit.clock.now(),
        ttlMs: 60_000,
      });
    await run(t.db, 'DELETE FROM scan_staff WHERE id = ?', [gone.id]);
    expect(await t.badgeRows('staff_id = ?', [gone.id])).toEqual([]);
    expect(await t.countOf('scan_badge_challenges', 'staff_id = ?', [gone.id])).toBe(0);
    expect(await getBadgePin(t.db, t.kit.org.id, gone.id)).toBeNull();
    expect(await t.badgeRows('staff_id = ?', [kept.id])).toHaveLength(1);
    expect(await t.countOf('scan_badge_challenges', 'staff_id = ?', [kept.id])).toBe(1);
    expect((await getBadgePin(t.db, t.kit.org.id, kept.id))?.hash).toBe('h');
  });
});
