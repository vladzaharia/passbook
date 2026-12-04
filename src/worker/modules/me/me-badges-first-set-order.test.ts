import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import {
  auditCount,
  captureMail,
  codeCount,
  codeOf,
  counts,
  firstBody,
  GOOD,
  NEW_PIN,
  pinAudit,
  putPin,
  STAFF_PIN,
  setupFirstSet,
  staffRow,
  userCount,
  WRONG,
} from './first-set-test-fixtures.ts';

let h: TestHarness;
let mail: ReturnType<typeof captureMail>;
beforeEach(async () => {
  h = await harness();
  mail = captureMail(h);
});
afterEach(() => h.restore());

const put = (staffId: string, headers: Record<string, string>, body: unknown) =>
  putPin(h, staffId, headers, body);
const answer = async (res: Response) => {
  const { requestId: _id, ...body } = (await res.json()) as Record<string, unknown>;
  return `${res.status} ${JSON.stringify(body)}`;
};

describe('first set: order of checks', () => {
  it('a stale sign-in is STEP_UP_REQUIRED even when the code is already spent', async () => {
    const { session, staff, badgeId, org, user, issue } = await setupFirstSet(h, {
      authTime: h.clock.now() - 700_000,
    });
    const issuedAt = await issue(badgeId);
    const row = await first<{ e: number }>(
      h.env.DB,
      'SELECT setup_expires_at AS e FROM scan_staff_badges WHERE id = ?',
      [badgeId],
    );
    expect(row?.e).toBeGreaterThan(issuedAt);
    await run(h.env.DB, 'INSERT INTO counters (key, window_start, count) VALUES (?, ?, 5)', [
      `scan:bsetup:${org.id}:${badgeId}:${issuedAt}`,
      row?.e ?? 0,
    ]);
    // The product reads the row dated by the expiry, so the helper sees the 5.
    expect(await codeCount(h, user.id, org.id, badgeId)).toBe(5);
    expect((await counts(h, user.id, org.id))[0]?.window_start).toBe(row?.e);
    const res = await put(staff.id, session.headers, firstBody(badgeId));
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('STEP_UP_REQUIRED');
    expect(await userCount(h, user.id, org.id)).toBeUndefined();
    expect(await codeCount(h, user.id, org.id, badgeId)).toBe(5);
  });

  it('an expired code reads expired for a right and a wrong code alike, before any compare', async () => {
    const { session, staff, badgeId, issue } = await setupFirstSet(h);
    await issue(badgeId, GOOD, 500);
    h.clock.advance(1000);
    const right = await put(staff.id, session.headers, firstBody(badgeId, GOOD));
    const wrong = await put(staff.id, session.headers, firstBody(badgeId, WRONG));
    const said = await answer(right);
    expect(said).toBe(await answer(wrong));
    expect(said).toContain('"code":"SETUP_CODE_EXPIRED"');
    expect((await staffRow(h, staff.id))?.h).toBeNull();
  });

  it('an expired code answers SETUP_CODE_EXPIRED and the attempt is counted like any other', async () => {
    const { session, staff, badgeId, issue, user, org } = await setupFirstSet(h);
    await issue(badgeId, GOOD, 500);
    h.clock.advance(1000);
    const res = await put(staff.id, session.headers, firstBody(badgeId, GOOD));
    expect(await codeOf(res)).toBe('SETUP_CODE_EXPIRED');
    // Counters are taken before the code is read (design step 4); expiry is decided after.
    expect(await codeCount(h, user.id, org.id, badgeId)).toBe(1);
    expect(await userCount(h, user.id, org.id)).toBe(1);
  });

  it('a missing MAC root is SETUP_CODE_EXPIRED, not a 500, and the code works once the root is back', async () => {
    const { session, staff, badgeId } = await setupFirstSet(h);
    const row = await first<{ v: number }>(
      h.env.DB,
      'SELECT setup_mac_version AS v FROM scan_staff_badges WHERE id = ?',
      [badgeId],
    );
    expect(row?.v).toBeGreaterThan(0);
    await run(h.env.DB, 'UPDATE scan_staff_badges SET setup_mac_version = 9999 WHERE id = ?', [
      badgeId,
    ]);
    const res = await put(staff.id, session.headers, firstBody(badgeId));
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('SETUP_CODE_EXPIRED');
    expect((await staffRow(h, staff.id))?.h).toBeNull();
    await run(h.env.DB, 'UPDATE scan_staff_badges SET setup_mac_version = ? WHERE id = ?', [
      row?.v ?? 0,
      badgeId,
    ]);
    expect((await put(staff.id, session.headers, firstBody(badgeId))).status).toBe(200);
  });
});

describe('first set: no oracle before ownership', () => {
  const breakIt: Record<string, (c: Awaited<ReturnType<typeof setupFirstSet>>) => Promise<string>> =
    {
      'a signed-in non-owner': async (c) => {
        return (await makeUser(c.f)).id;
      },
      'an owner whose link ended with the holder': async (c) => {
        await run(
          h.env.DB,
          "UPDATE scan_staff_badges SET ended_at = ?, end_cause = 'holder_changed' WHERE id = ?",
          [h.clock.now(), c.badgeId],
        );
        return c.user.id;
      },
      'an owner whose pass was voided': async (c) => {
        await run(h.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [c.passId]);
        return c.user.id;
      },
      'an owner whose pass was deleted': async (c) => {
        await run(h.env.DB, 'UPDATE passes SET deleted_at = ? WHERE id = ?', [
          h.clock.now(),
          c.passId,
        ]);
        return c.user.id;
      },
      'an owner whose pass is quarantined test data': async (c) => {
        await run(h.env.DB, 'UPDATE passes SET test_data_quarantined = 1 WHERE id = ?', [c.passId]);
        return c.user.id;
      },
      'an owner whose pass was removed': async (c) => {
        await run(h.env.DB, 'UPDATE passes SET removed_at = ? WHERE id = ?', [
          h.clock.now(),
          c.passId,
        ]);
        return c.user.id;
      },
    };

  it('a fresh owner gets a real code verdict, so the cases below are not vacuous', async () => {
    const { session, staff, badgeId } = await setupFirstSet(h);
    const res = await put(staff.id, session.headers, firstBody(badgeId, WRONG));
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('SETUP_CODE_INVALID');
  });

  it.each(Object.keys(breakIt))(
    '%s gets one answer for a valid code, a wrong code and an unknown badge, and spends nothing',
    async (name) => {
      const c = await setupFirstSet(h);
      const actorId = await (breakIt[name] as (c: unknown) => Promise<string>)(c);
      const headers =
        actorId === c.user.id
          ? c.session.headers
          : (await makeSession(c.f, { userId: actorId })).headers;
      const answers = [
        await put(c.staff.id, headers, firstBody(c.badgeId, GOOD)),
        await put(c.staff.id, headers, firstBody(c.badgeId, WRONG)),
        await put(c.staff.id, headers, firstBody('no-such-badge', GOOD)),
      ];
      const texts = await Promise.all(answers.map(answer));
      expect(new Set(texts).size).toBe(1);
      expect(answers[0]?.status).toBe(404);
      expect(JSON.parse(texts[0]?.slice(4) ?? '{}').code).toBe('BADGE_NOT_FOUND');
      expect(await counts(h, c.user.id, c.org.id)).toEqual([]);
      expect(await counts(h, actorId, c.org.id)).toEqual([]);
      expect((await staffRow(h, c.staff.id))?.h).toBeNull();
      expect(await pinAudit(h, c.org.id)).toEqual([]);
    },
  );
});

describe('first set: a revoked sign-in', () => {
  it('is refused as signed out and spends nothing', async () => {
    const c = await setupFirstSet(h);
    await run(h.env.DB, 'UPDATE sessions SET revoked_at = ? WHERE user_id = ?', [
      h.clock.now(),
      c.user.id,
    ]);
    const res = await put(c.staff.id, c.session.headers, firstBody(c.badgeId));
    expect(res.status).toBe(401);
    expect(await counts(h, c.user.id, c.org.id)).toEqual([]);
    expect((await staffRow(h, c.staff.id))?.h).toBeNull();
    expect(await pinAudit(h, c.org.id)).toEqual([]);
  });
});

describe('first set: modes do not mix', () => {
  it('a Test badge answers a dry run and changes nothing on the person, its audit or its mail', async () => {
    const c = await setupFirstSet(h, { code: false });
    const test = await c.link('test');
    await c.issue(test.id);
    const before = await staffRow(h, c.staff.id);
    expect(before).not.toBeNull();
    const res = await put(c.staff.id, c.session.headers, firstBody(test.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, dryRun: true });
    expect(await staffRow(h, c.staff.id)).toEqual(before);
    expect(await pinAudit(h, c.org.id)).toEqual([]);
    expect(await auditCount(h, c.org.id, 'scan_staff.badge_pin_set')).toBe(0);
    expect(mail).toHaveLength(0);
    // The Live link owns no counter and still has its own code.
    expect(await codeCount(h, c.user.id, c.org.id, c.badgeId)).toBeUndefined();
    const live = await c.link('live');
    await c.issue(live.id);
    expect((await put(c.staff.id, c.session.headers, firstBody(live.id))).status).toBe(200);
  });

  it('a Live code cannot be used through a Test link, and a Test code not through a Live link', async () => {
    const c = await setupFirstSet(h, { code: false });
    const live = await c.link('live');
    const test = await c.link('test');
    await c.issue(live.id, GOOD);
    await c.issue(test.id, WRONG);
    const a = await put(c.staff.id, c.session.headers, firstBody(test.id, GOOD));
    expect(await codeOf(a)).toBe('SETUP_CODE_INVALID');
    const b = await put(c.staff.id, c.session.headers, firstBody(live.id, WRONG));
    expect(await codeOf(b)).toBe('SETUP_CODE_INVALID');
    expect((await staffRow(h, c.staff.id))?.h).toBeNull();
    // Each code still works on its own link.
    expect(
      await (await put(c.staff.id, c.session.headers, firstBody(test.id, WRONG))).json(),
    ).toEqual({ ok: true, dryRun: true });
    expect(
      await (await put(c.staff.id, c.session.headers, firstBody(live.id, GOOD))).json(),
    ).toEqual({ ok: true });
  });
});

describe('first set: the staff PIN is no proof', () => {
  const arms: [string, unknown][] = [
    ['the change arm with the staff PIN as current', { current: STAFF_PIN, pin: NEW_PIN }],
    ['a first-set arm with the staff PIN as the code', { setupCode: STAFF_PIN, pin: NEW_PIN }],
    ['a first-set arm with a current PIN and no code', { current: NEW_PIN, pin: NEW_PIN }],
    ['both a code and a current PIN', { setupCode: GOOD, current: STAFF_PIN, pin: NEW_PIN }],
    ['a badge and a PIN only', { pin: NEW_PIN }],
  ];

  it.each(arms)('refuses %s and writes nothing', async (_name, shape) => {
    const c = await setupFirstSet(h);
    const body = { badgeId: c.badgeId, ...(shape as object) };
    for (const b of [body, shape]) {
      const res = await put(c.staff.id, c.session.headers, b);
      expect([403, 422]).toContain(res.status);
      expect(res.status).not.toBe(200);
    }
    expect((await staffRow(h, c.staff.id))?.h).toBeNull();
    expect(await pinAudit(h, c.org.id)).toEqual([]);
    // The real code still works afterwards.
    expect((await put(c.staff.id, c.session.headers, firstBody(c.badgeId))).status).toBe(200);
  });

  it('the change arm with the staff PIN says SETUP_CODE_INVALID while no personal PIN exists', async () => {
    const c = await setupFirstSet(h);
    const res = await put(c.staff.id, c.session.headers, { current: STAFF_PIN, pin: NEW_PIN });
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('SETUP_CODE_INVALID');
  });
});

describe('POST /me/badges/{staffId}/not-me after a first set', () => {
  const post = (staffId: string, headers: Record<string, string>, body: unknown) =>
    h.call(`/api/v1/me/badges/${staffId}/not-me`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('writes the audit row and leaves the PIN, while a non-owner is refused and writes none', async () => {
    const c = await setupFirstSet(h);
    expect((await put(c.staff.id, c.session.headers, firstBody(c.badgeId))).status).toBe(200);
    const set = await staffRow(h, c.staff.id);
    expect(set?.h).toBeTruthy();
    const stranger = await makeSession(c.f, { userId: (await makeUser(c.f)).id });
    const refused = await post(c.staff.id, stranger.headers, { badgeId: c.badgeId });
    expect(refused.status).toBe(404);
    expect(await auditCount(h, c.org.id, 'scan_staff.badge_pin_not_me')).toBe(0);
    const res = await post(c.staff.id, c.session.headers, { badgeId: c.badgeId });
    expect(res.status).toBe(200);
    expect(await auditCount(h, c.org.id, 'scan_staff.badge_pin_not_me')).toBe(1);
    expect(await staffRow(h, c.staff.id)).toEqual(set);
  });
});
