import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import {
  captureMail,
  codeCount,
  codeOf,
  counts,
  firstBody,
  GOOD,
  NEW_PIN,
  putPin,
  setupFirstSet,
  staffRow,
  userCount,
  WRONG,
} from './first-set-test-fixtures.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
  captureMail(h);
});
afterEach(() => h.restore());

const HOUR = 60 * 60_000;
const put = (staffId: string, headers: Record<string, string>, body: unknown) =>
  putPin(h, staffId, headers, body);
const seedCounter = (key: string, windowStart: number, count: number) =>
  run(h.env.DB, 'INSERT INTO counters (key, window_start, count) VALUES (?, ?, ?)', [
    key,
    windowStart,
    count,
  ]);

describe('first set: caps and release rules', () => {
  it('five misses kill the code: the right code is 429 with a retry-after and nothing is written', async () => {
    const { session, staff, user, org, badgeId } = await setupFirstSet(h);
    for (let i = 0; i < 5; i++) {
      expect(await codeOf(await put(staff.id, session.headers, firstBody(badgeId, WRONG)))).toBe(
        'SETUP_CODE_INVALID',
      );
    }
    expect(await codeCount(h, user.id, org.id, badgeId)).toBe(5);
    const locked = await put(staff.id, session.headers, firstBody(badgeId));
    expect(locked.status).toBe(429);
    expect(await codeOf(locked)).toBe('PIN_LOCKED');
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    const row = await staffRow(h, staff.id);
    expect(row).not.toBeNull();
    expect(row?.h).toBeNull();
    expect(await codeCount(h, user.id, org.id, badgeId)).toBe(5);
  });

  it('a spent code asks the caller to wait at least until the code itself expires', async () => {
    const { session, staff, badgeId } = await setupFirstSet(h);
    for (let i = 0; i < 5; i++) await put(staff.id, session.headers, firstBody(badgeId, WRONG));
    const locked = await put(staff.id, session.headers, firstBody(badgeId));
    // The code was issued a second ago with a 7 day life.
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThanOrEqual(6 * 24 * 3600);
  });

  it('a wrong code is never given back: the code count follows the misses', async () => {
    const { session, staff, user, org, badgeId } = await setupFirstSet(h);
    await put(staff.id, session.headers, firstBody(badgeId, WRONG));
    await put(staff.id, session.headers, firstBody(badgeId, WRONG));
    expect(await codeCount(h, user.id, org.id, badgeId)).toBe(2);
    expect(await userCount(h, user.id, org.id)).toBe(2);
  });

  it('a right code releases the code count by one and keeps the user count', async () => {
    const { session, staff, user, org, badgeId } = await setupFirstSet(h);
    await put(staff.id, session.headers, firstBody(badgeId, WRONG));
    await put(staff.id, session.headers, firstBody(badgeId, WRONG));
    const ok = await put(staff.id, session.headers, firstBody(badgeId));
    expect(ok.status).toBe(200);
    expect(await codeCount(h, user.id, org.id, badgeId)).toBe(2);
    expect(await userCount(h, user.id, org.id)).toBe(3);
  });

  it('the user count is not released on a clean first success', async () => {
    const { session, staff, user, org, badgeId } = await setupFirstSet(h);
    expect(await counts(h, user.id, org.id)).toEqual([]);
    const res = await put(staff.id, session.headers, firstBody(badgeId));
    expect(res.status).toBe(200);
    expect(await userCount(h, user.id, org.id)).toBe(1);
    expect(await codeCount(h, user.id, org.id, badgeId)).toBe(0);
  });

  it('six requests an hour per user across badges: the seventh is 429 even with a right code', async () => {
    const a = await setupFirstSet(h);
    const b = await a.link('live');
    await a.issue(b.id);
    for (let i = 0; i < 5; i++)
      await put(a.staff.id, a.session.headers, firstBody(a.badgeId, WRONG));
    await put(a.staff.id, a.session.headers, firstBody(b.id, WRONG));
    expect(await userCount(h, a.user.id, a.org.id)).toBe(6);
    expect(await codeCount(h, a.user.id, a.org.id, b.id)).toBe(1);
    const res = await put(a.staff.id, a.session.headers, firstBody(b.id));
    expect(res.status).toBe(429);
    expect(await codeOf(res)).toBe('PIN_LOCKED');
    const wait = Number(res.headers.get('retry-after'));
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(3600);
    expect((await staffRow(h, a.staff.id))?.h).toBeNull();
  });

  it('takes both counters or neither: a spent user cap leaves the code count alone', async () => {
    const { session, staff, user, org, badgeId } = await setupFirstSet(h);
    const now = h.clock.now();
    await seedCounter(`scan:bpin-user:${user.id}`, now - (now % HOUR), 6);
    expect(await userCount(h, user.id, org.id)).toBe(6);
    const res = await put(staff.id, session.headers, firstBody(badgeId));
    expect(res.status).toBe(429);
    expect(await userCount(h, user.id, org.id)).toBe(6);
    expect(await codeCount(h, user.id, org.id, badgeId)).toBeUndefined();
  });

  it('takes both counters or neither: a spent code leaves the user count alone', async () => {
    const { session, staff, user, org, badgeId, issue } = await setupFirstSet(h);
    const issuedAt = await issue(badgeId);
    const now = h.clock.now();
    // The code's counter row is dated by the code's expiry, so the daily cleanup cannot revive a locked code.
    const row = await h.env.DB.prepare(
      'SELECT setup_expires_at AS e FROM scan_staff_badges WHERE id = ?',
    )
      .bind(badgeId)
      .first<{ e: number }>();
    await seedCounter(`scan:bsetup:${org.id}:${badgeId}:${issuedAt}`, row?.e ?? 0, 5);
    await seedCounter(`scan:bpin-user:${user.id}`, now - (now % HOUR), 2);
    expect(await codeCount(h, user.id, org.id, badgeId)).toBe(5);
    const res = await put(staff.id, session.headers, firstBody(badgeId));
    expect(res.status).toBe(429);
    expect(await userCount(h, user.id, org.id)).toBe(2);
    expect(await codeCount(h, user.id, org.id, badgeId)).toBe(5);
  });
});

describe('first set: code input', () => {
  it.each([
    ['lower case', '7kcm-4xhf'],
    ['spaces', ' 7KCM 4XHF '],
    ['no dash', '7KCM4XHF'],
    ['the dash form', '7KCM-4XHF'],
  ])('verifies the same code typed with %s', async (_name, typed) => {
    const { session, staff, badgeId } = await setupFirstSet(h);
    const res = await put(staff.id, session.headers, firstBody(badgeId, typed));
    expect(res.status).toBe(200);
    expect((await staffRow(h, staff.id))?.h).toBeTruthy();
  });

  it('a malformed code is 422 and spends nothing, while a well-formed wrong one spends', async () => {
    const { session, staff, user, org, badgeId } = await setupFirstSet(h);
    for (const bad of ['abc', '7KCM-4XH', '7KCM-4XHFF', '7KC!-4XHF', '']) {
      const res = await put(staff.id, session.headers, firstBody(badgeId, bad));
      expect(res.status).toBe(422);
    }
    expect(await counts(h, user.id, org.id)).toEqual([]);
    const wrong = await put(staff.id, session.headers, firstBody(badgeId, WRONG));
    expect(wrong.status).toBe(403);
    expect(await userCount(h, user.id, org.id)).toBe(1);
  });

  it('a new PIN that is not four to six digits is 422 and spends nothing', async () => {
    const { session, staff, user, org, badgeId } = await setupFirstSet(h);
    const res = await put(staff.id, session.headers, firstBody(badgeId, GOOD, 'abcd'));
    expect(res.status).toBe(422);
    expect(await counts(h, user.id, org.id)).toEqual([]);
    const ok = await put(staff.id, session.headers, firstBody(badgeId, GOOD, NEW_PIN));
    expect(ok.status).toBe(200);
  });
});
