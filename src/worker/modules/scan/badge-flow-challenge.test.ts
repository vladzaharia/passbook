import { beforeAll, describe, expect, it } from 'vitest';
import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { first, run } from '../../platform/db.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';
import { nextUid } from './badge-resolve-test-fixtures.ts';
import { createBadgeChallenge } from './repo-badge-challenges.ts';
import { enrolledSunTag, sunCounter, sunKeyset, sunTap } from './sun-test-fixtures.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});

const PIN = '482913';

/** A person with a PIN, a policy that asks for it, and a device holding their sign-in challenge. */
async function asked() {
  await f.policy('high');
  const p = await f.person(PIN);
  const d = await f.device();
  const { challenge } = await f.body<{ challenge: string }>(await f.badge(d, p.read));
  return { ...p, d, challenge };
}

const badgeOf = async (staffId: string) =>
  (
    await first<{ id: string }>(f.db, 'SELECT id FROM scan_staff_badges WHERE staff_id = ?', [
      staffId,
    ])
  )?.id ?? null;

async function invalid(res: Response) {
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ code: 'BADGE_CHALLENGE_INVALID' });
}

describe('sign-in challenge', () => {
  it('signs in with the right PIN and stores a high level', async () => {
    const { d, challenge, staffId } = await asked();
    expect((await f.badgePin(d, challenge, PIN)).status).toBe(200);
    expect(await f.bound(d)).toMatchObject({ staff_id: staffId, staff_level: 'high' });
  });

  it('is single use', async () => {
    const { d, challenge } = await asked();
    expect((await f.badgePin(d, challenge, PIN)).status).toBe(200);
    await f.signOut(d);
    await invalid(await f.badgePin(d, challenge, PIN));
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it('takes one of two parallel answers', async () => {
    const { d, challenge } = await asked();
    const [a, b] = await Promise.all([
      f.badgePin(d, challenge, PIN),
      f.badgePin(d, challenge, PIN),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 400]);
  });

  it('expires after its time to live', async () => {
    const { d, challenge } = await asked();
    f.kit.clock.advance(BADGE_LIMITS.challengeMs + 1);
    await invalid(await f.badgePin(d, challenge, PIN));
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it('answers a wrong PIN on an expired challenge as an invalid challenge and counts no miss', async () => {
    const { d, challenge, staffId } = await asked();
    f.kit.clock.advance(BADGE_LIMITS.challengeMs + 1);
    const res = await f.badgePin(d, challenge, '000000');
    const misses = await f.countOf('counters', 'key LIKE ?', [`scan:bpin%${staffId}`]);
    expect(await res.json()).toMatchObject({ code: 'BADGE_CHALLENGE_INVALID' });
    expect(misses).toBe(0);
  });

  it('is dead after three PIN tries, a right one included', async () => {
    const { d, challenge } = await asked();
    for (let i = 0; i < 3; i++) expect((await f.badgePin(d, challenge, '000000')).status).toBe(400);
    await invalid(await f.badgePin(d, challenge, PIN));
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it('still takes a right PIN on the third try', async () => {
    const { d, challenge } = await asked();
    for (let i = 0; i < 2; i++) await f.badgePin(d, challenge, '000000');
    expect((await f.badgePin(d, challenge, PIN)).status).toBe(200);
  });

  it('refuses the PIN step when the pass moved a generation after the read', async () => {
    const { d, challenge, staffId } = await asked();
    await run(
      f.db,
      `UPDATE passes SET lifecycle_generation = lifecycle_generation + 1
       WHERE id = (SELECT pass_id FROM scan_staff_badges WHERE staff_id = ?)`,
      [staffId],
    );
    expect((await f.badgePin(d, challenge, PIN)).status).toBe(403);
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it('refuses the PIN step when the policy moved after the read', async () => {
    const { d, challenge } = await asked();
    await run(f.db, 'UPDATE orgs SET config_revision = config_revision + 1 WHERE id = ?', [
      f.kit.org.id,
    ]);
    expect((await f.badgePin(d, challenge, PIN)).status).not.toBe(200);
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it('is refused on another device and still works on its own', async () => {
    const { d, challenge } = await asked();
    const other = await f.device();
    await invalid(await f.badgePin(other, challenge, PIN));
    expect((await f.bound(other)).staff_id).toBeNull();
    expect((await f.badgePin(d, challenge, PIN)).status).toBe(200);
  });

  it('is refused when it never existed', async () => {
    const d = await f.device();
    await invalid(await f.badgePin(d, 'nope', PIN));
  });

  it('is refused after the person PIN changed', async () => {
    const { d, challenge, staffId } = await asked();
    await f.setPin(staffId, '735102');
    f.kit.clock.advance(1000);
    await run(f.db, 'UPDATE scan_staff SET auth_epoch = auth_epoch + 1 WHERE id = ?', [staffId]);
    await invalid(await f.badgePin(d, challenge, '735102'));
  });

  it('is refused when it was made for a badge of another person', async () => {
    const { d, challenge } = await asked();
    const other = await f.person();
    const row = await f.countOf('scan_staff_badges', 'staff_id = ?', [other.staffId]);
    expect(row).toBe(1);
    await run(
      f.db,
      'UPDATE scan_badge_challenges SET badge_id = (SELECT id FROM scan_staff_badges WHERE staff_id = ?) WHERE id = ?',
      [other.staffId, challenge],
    );
    const res = await f.badgePin(d, challenge, PIN);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'BADGE_NOT_ACCEPTED' });
  });
});

describe('purpose binding', () => {
  /** A device signed in at Low whose person holds a PIN, so a step-up read asks for it. */
  async function boundAtLow() {
    await f.policy('low');
    const p = await f.person(PIN);
    const d = await f.device();
    expect((await f.badge(d, p.read)).status).toBe(200);
    return { ...p, d };
  }

  it('does not let a sign-in challenge raise a step-up', async () => {
    const { d, staffId } = await boundAtLow();
    const made = await createBadgeChallenge(f.db, f.kit.org.id, {
      id: 'sign-in-challenge',
      scannerId: d.id,
      staffId,
      badgeId: (await f.bound(d)).staff_badge_id,
      purpose: 'sign_in',
      factor: 'static',
      now: f.kit.clock.now(),
      ttlMs: BADGE_LIMITS.challengeMs,
    });
    await invalid(await f.stepUp(d, { challenge: made.id, pin: PIN }));
    expect((await f.bound(d)).staff_step_level).toBeNull();
  });

  it('does not let a step-up challenge sign in', async () => {
    const { d, read } = await boundAtLow();
    const step = await f.stepUp(d, { read });
    expect(step.status).toBe(401);
    const { challenge } = await f.body<{ challenge: string }>(step);
    await invalid(await f.badgePin(d, challenge, PIN));
  });

  it('raises a step-up through its own challenge', async () => {
    const { d, read } = await boundAtLow();
    const { challenge } = await f.body<{ challenge: string }>(await f.stepUp(d, { read }));
    expect((await f.stepUp(d, { challenge, pin: PIN })).status).toBe(200);
    expect((await f.bound(d)).staff_step_level).toBe('high');
  });

  it('does not let an override challenge sign in or step up', async () => {
    const { d, staffId } = await boundAtLow();
    const badgeId = (await f.bound(d)).staff_badge_id;
    const made = await createBadgeChallenge(f.db, f.kit.org.id, {
      id: 'override-challenge',
      scannerId: d.id,
      staffId,
      badgeId,
      purpose: 'override',
      factor: 'static',
      now: f.kit.clock.now(),
      ttlMs: BADGE_LIMITS.challengeMs,
    });
    await invalid(await f.badgePin(d, made.id, PIN));
    await invalid(await f.stepUp(d, { challenge: made.id, pin: PIN }));
  });

  it('does not let a step-up challenge of another person raise this binding', async () => {
    const { d } = await boundAtLow();
    const other = await f.person(PIN);
    const made = await createBadgeChallenge(f.db, f.kit.org.id, {
      id: 'other-person-step',
      scannerId: d.id,
      staffId: other.staffId,
      badgeId: await badgeOf(other.staffId),
      purpose: 'step_up',
      factor: 'static',
      now: f.kit.clock.now(),
      ttlMs: BADGE_LIMITS.challengeMs,
    });
    await invalid(await f.stepUp(d, { challenge: made.id, pin: PIN }));
  });
});

describe('Secure tag challenge', () => {
  async function secure() {
    await f.policy('high');
    const pass = await f.pass();
    const ks = await sunKeyset(f.kit, f.kit.org.id);
    const uid = nextUid('04c3');
    const { tagId, bindingId } = await enrolledSunTag(f.kit, ks, uid, pass, 5);
    const staffId = await f.linkTo(pass);
    await f.setPin(staffId, PIN);
    const d = await f.device();
    const tap = await sunTap(ks, uid, 6);
    return { d, tap, tagId, bindingId, staffId };
  }

  it('spends the counter with the challenge, in the first answer', async () => {
    const { d, tap, tagId } = await secure();
    const res = await f.badge(d, { tag: tap, method: 'nfc' });
    expect(res.status).toBe(401);
    expect(await sunCounter(f.kit, tagId)).toBe(6);
    expect(await f.challengeRows('scanner_id = ?', [d.id])).toBe(1);
  });

  it('refuses a replay of the same tap and issues no second challenge', async () => {
    const { d, tap } = await secure();
    expect((await f.badge(d, { tag: tap, method: 'nfc' })).status).toBe(401);
    const again = await f.badge(d, { tag: tap, method: 'nfc' });
    expect(again.status).toBe(403);
    expect(await f.challengeRows('scanner_id = ?', [d.id])).toBe(1);
  });

  it('signs in on the PIN without spending the counter again', async () => {
    const { d, tap, tagId, staffId } = await secure();
    const { challenge } = await f.body<{ challenge: string }>(
      await f.badge(d, { tag: tap, method: 'nfc' }),
    );
    expect((await f.badgePin(d, challenge, PIN)).status).toBe(200);
    expect(await sunCounter(f.kit, tagId)).toBe(6);
    expect(await f.bound(d)).toMatchObject({ staff_id: staffId, staff_level: 'high' });
  });

  it('refuses the PIN step when the tag was unbound after the read', async () => {
    const { d, tap, bindingId } = await secure();
    const { challenge } = await f.body<{ challenge: string }>(
      await f.badge(d, { tag: tap, method: 'nfc' }),
    );
    await run(
      f.db,
      "UPDATE tag_bindings SET ended_at = ?, ended_by_type = 'user', ended_by = 'admin-1', end_cause = 'admin' WHERE id = ?",
      [f.kit.clock.now(), bindingId],
    );
    const res = await f.badgePin(d, challenge, PIN);
    expect(res.status).toBe(403);
    expect((await f.bound(d)).staff_id).toBeNull();
  });
});
