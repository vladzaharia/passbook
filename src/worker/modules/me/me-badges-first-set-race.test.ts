import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import {
  auditCount,
  captureMail,
  codeOf,
  firstBody,
  GOOD,
  NEW_PIN,
  pinAudit,
  putPin,
  setupFirstSet,
  staffRow,
  WRONG,
} from './first-set-test-fixtures.ts';

let h: TestHarness;
let realDb: D1Database;
beforeEach(async () => {
  h = await harness();
  realDb = h.env.DB;
  captureMail(h);
});
afterEach(() => h.restore());

const put = (staffId: string, headers: Record<string, string>, body: unknown) =>
  putPin(h, staffId, headers, body);

/**
 * Runs `between` once, after a request has read and verified everything and just before its write
 * batch (the first batch of more than two statements) commits. This drives a race without timing.
 */
function beforeCommit(between: () => Promise<void>) {
  let fired = false;
  h.env.DB = new Proxy(realDb, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (prop !== 'batch') return typeof value === 'function' ? value.bind(target) : value;
      return async (stmts: D1PreparedStatement[]) => {
        if (!fired && stmts.length > 2) {
          fired = true;
          await between();
        }
        return target.batch(stmts);
      };
    },
  });
  return () => fired;
}

describe('first set: two writers, one winner', () => {
  it('a first set that finishes between the other one read and wrote makes the other lose', async () => {
    const { session, staff, org, badgeId } = await setupFirstSet(h);
    const before = await staffRow(h, staff.id);
    let inner: Response | undefined;
    const fired = beforeCommit(async () => {
      inner = await put(staff.id, session.headers, firstBody(badgeId, GOOD, '715204'));
    });
    const outer = await put(staff.id, session.headers, firstBody(badgeId, GOOD, NEW_PIN));
    expect(fired()).toBe(true);
    expect(inner?.status).toBe(200);
    expect(outer.status).toBe(409);
    expect(await codeOf(outer)).toBe('BADGE_CHANGED');
    const after = await staffRow(h, staff.id);
    expect(before?.h).toBeNull();
    expect(after?.h).toBeTruthy();
    expect(after?.e).toBe((before?.e ?? 0) + 1);
    expect(await pinAudit(h, org.id)).toHaveLength(1);
  });

  it('the stored PIN is the winner, not the loser', async () => {
    const { session, staff, badgeId } = await setupFirstSet(h);
    const hashes: (string | null | undefined)[] = [];
    beforeCommit(async () => {
      await put(staff.id, session.headers, firstBody(badgeId, GOOD, '715204'));
      hashes.push((await staffRow(h, staff.id))?.h);
    });
    await put(staff.id, session.headers, firstBody(badgeId, GOOD, NEW_PIN));
    expect(hashes[0]).toBeTruthy();
    expect((await staffRow(h, staff.id))?.h).toBe(hashes[0]);
  });

  it('two requests started together write one PIN and bump the epoch once', async () => {
    const { session, staff, org, badgeId } = await setupFirstSet(h);
    const before = await staffRow(h, staff.id);
    const results = await Promise.all([
      put(staff.id, session.headers, firstBody(badgeId, GOOD, NEW_PIN)),
      put(staff.id, session.headers, firstBody(badgeId, GOOD, '715204')),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status !== 200)).toHaveLength(1);
    expect((await staffRow(h, staff.id))?.e).toBe((before?.e ?? 0) + 1);
    expect(await pinAudit(h, org.id)).toHaveLength(1);
  });
});

describe('first set: the write re-checks what the read saw', () => {
  const changes: [string, (ctx: Awaited<ReturnType<typeof setupFirstSet>>) => Promise<void>][] = [
    [
      'another PIN was set',
      (c) =>
        run(
          realDb,
          "UPDATE scan_staff SET badge_pin_hash = 'x', badge_pin_set_at = 1, badge_pin_mac_version = 1 WHERE id = ?",
          [c.staff.id],
        ).then(() => undefined),
    ],
    ['the code was reissued', (c) => c.issue(c.badgeId, WRONG).then(() => undefined)],
    [
      'the link ended',
      (c) =>
        run(
          realDb,
          "UPDATE scan_staff_badges SET ended_at = ?, end_cause = 'unlinked' WHERE id = ?",
          [h.clock.now(), c.badgeId],
        ).then(() => undefined),
    ],
    [
      'the staff member was disabled',
      (c) =>
        run(realDb, 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
          h.clock.now(),
          c.staff.id,
        ]).then(() => undefined),
    ],
    [
      'the pass was voided',
      (c) =>
        run(realDb, "UPDATE passes SET status = 'voided' WHERE id = ?", [c.passId]).then(
          () => undefined,
        ),
    ],
  ];

  it.each(changes)('writes nothing when %s between the read and the write', async (_n, change) => {
    const ctx = await setupFirstSet(h);
    const before = await first<{ n: number }>(
      realDb,
      'SELECT COUNT(*) AS n FROM scan_staff WHERE id = ?',
      [ctx.staff.id],
    );
    expect(before?.n).toBe(1);
    const pinBefore = (await staffRow(h, ctx.staff.id))?.h;
    let changed = false;
    const fired = beforeCommit(async () => {
      await change(ctx);
      changed = true;
    });
    const res = await put(ctx.staff.id, ctx.session.headers, firstBody(ctx.badgeId));
    expect(fired()).toBe(true);
    expect(changed).toBe(true);
    expect(res.status).toBe(409);
    expect(await codeOf(res)).toBe('BADGE_CHANGED');
    // The only PIN there is, is the one the change wrote (or none).
    const pinAfter = (await staffRow(h, ctx.staff.id))?.h;
    expect(pinAfter === pinBefore || pinAfter === 'x').toBe(true);
    expect(await pinAudit(h, ctx.org.id)).toEqual([]);
  });
});

describe('first set: a code is dead after', () => {
  it('it was replaced by a newer code', async () => {
    const { session, staff, badgeId, issue } = await setupFirstSet(h);
    h.clock.advance(1000);
    await issue(badgeId, WRONG);
    expect(await codeOf(await put(staff.id, session.headers, firstBody(badgeId, GOOD)))).toBe(
      'SETUP_CODE_INVALID',
    );
    expect((await staffRow(h, staff.id))?.h).toBeNull();
    const ok = await put(staff.id, session.headers, firstBody(badgeId, WRONG));
    expect(ok.status).toBe(200);
  });

  it('an admin reset moved badge_pin_changed_at past its issue time', async () => {
    const { session, staff, badgeId } = await setupFirstSet(h);
    await run(realDb, 'UPDATE scan_staff SET badge_pin_changed_at = ? WHERE id = ?', [
      h.clock.now(),
      staff.id,
    ]);
    expect((await staffRow(h, staff.id))?.c).toBe(h.clock.now());
    const res = await put(staff.id, session.headers, firstBody(badgeId));
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('SETUP_CODE_INVALID');
    expect((await staffRow(h, staff.id))?.h).toBeNull();
  });

  it('the link ended', async () => {
    const { session, staff, badgeId } = await setupFirstSet(h);
    await run(
      realDb,
      "UPDATE scan_staff_badges SET ended_at = ?, end_cause = 'unlinked' WHERE id = ?",
      [h.clock.now(), badgeId],
    );
    const res = await put(staff.id, session.headers, firstBody(badgeId));
    expect(res.status).toBe(404);
    expect(await codeOf(res)).toBe('BADGE_NOT_FOUND');
    expect((await staffRow(h, staff.id))?.h).toBeNull();
  });

  it('the staff member was disabled', async () => {
    const { session, staff, badgeId, org } = await setupFirstSet(h);
    await run(realDb, 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
      h.clock.now(),
      staff.id,
    ]);
    const res = await put(staff.id, session.headers, firstBody(badgeId));
    expect(res.status).toBe(404);
    expect((await staffRow(h, staff.id))?.h).toBeNull();
    expect(await auditCount(h, org.id, 'scan_staff.badge_pin_set')).toBe(0);
  });

  it('a PIN was already set', async () => {
    const { session, staff, badgeId, org, issue } = await setupFirstSet(h);
    await run(
      realDb,
      "UPDATE scan_staff SET badge_pin_hash = 'x', badge_pin_set_at = 1, badge_pin_mac_version = 1 WHERE id = ?",
      [staff.id],
    );
    // Re-plant the code the PIN trigger cleared: a PIN still beats it.
    await issue(badgeId);
    const res = await put(staff.id, session.headers, firstBody(badgeId));
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('SETUP_CODE_INVALID');
    expect(await pinAudit(h, org.id)).toEqual([]);
  });
});
