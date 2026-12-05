import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import {
  enrolledSunTag,
  type SunKeyset,
  sunCounter,
  sunKeyset,
  sunTap,
} from './sun-test-fixtures.ts';
import { type EnrollFixture, enrollFixture } from './tags-enroll-test-fixtures.ts';
import { key } from './test-kit.ts';

let f: EnrollFixture;
let ks: SunKeyset;
beforeAll(async () => {
  f = await enrollFixture();
  ks = await sunKeyset(f.kit, f.kit.org.id, { diversify: true });
});

const json = async (res: Response) => (await res.json()) as Record<string, unknown>;
let uidSeq = 0;
const uid7 = () => `04d1${(++uidSeq).toString(16).padStart(10, '0')}`;
const row = async (uid: string) => {
  const { ref } = await tagRef(f.kit.env, f.kit.org.id, 'live', uid);
  return first<{ ctr: number; uid_fixed: number }>(
    f.kit.env.DB,
    `SELECT s.ctr, s.uid_fixed FROM nfc_tags t JOIN nfc_tag_sun s ON s.tag_id = t.id
     WHERE t.org_id = ? AND t.mode = 'live' AND t.tag_ref = ?`,
    [f.kit.org.id, ref],
  );
};
/** The tap as a reader that names no ID (a phone or a relay) reports it. */
const noUid = async (uid: string, ctr: number) => {
  const { uid: _dropped, ...rest } = await sunTap(ks, uid, ctr);
  return rest;
};

describe('a SUN read that does not name the tag it came from', () => {
  it('enrols with the fixed ID, then refuses a read without one and uses its counter up', async () => {
    const desk = await f.desk();
    const { card } = await f.pass();
    const uid = uid7();
    expect((await f.bind(desk, { card, tag: await sunTap(ks, uid, 3) })).status).toBe(200);
    expect(await row(uid)).toMatchObject({ ctr: 3, uid_fixed: 1 });

    const relayed = await noUid(uid, 6);
    expect(await json(await f.inspect(desk, relayed))).toMatchObject({ state: 'invalid' });
    expect(await row(uid)).toMatchObject({ ctr: 6 });
    // The counter is gone: the same URL with the right ID is a replay on every path.
    const replay = await sunTap(ks, uid, 6);
    expect(await json(await f.inspect(desk, replay))).toMatchObject({ state: 'invalid' });
    const bound = await f.bind(desk, { card: (await f.pass()).card, tag: replay });
    expect(bound.status).toBe(409);
    expect(await json(bound)).toMatchObject({ code: 'TAG_CHECK_FAILED' });
  });

  it('refuses a random-ID claim for a fixed-ID tag, and a wrong ID burns the read', async () => {
    const desk = await f.desk();
    const { card } = await f.pass();
    const uid = uid7();
    await f.bind(desk, { card, tag: await sunTap(ks, uid, 1) });
    const random = { ...(await noUid(uid, 4)), uid: '08aabbcc', uidRandom: true };
    expect(await json(await f.inspect(desk, random))).toMatchObject({ state: 'invalid' });
    expect(await row(uid)).toMatchObject({ ctr: 4 });
    const wrong = { ...(await sunTap(ks, uid, 7)), uid: '04aaaaaaaaaaaa' };
    expect(await json(await f.inspect(desk, wrong))).toMatchObject({ state: 'invalid' });
    expect(await row(uid)).toMatchObject({ ctr: 7 });
  });

  it('keeps a tag enrolled without an ID, and a Basic tag, working', async () => {
    const desk = await f.desk();
    const { card } = await f.pass();
    const uid = uid7();
    expect((await f.bind(desk, { card, tag: await noUid(uid, 2) })).status).toBe(200);
    expect(await row(uid)).toMatchObject({ ctr: 2, uid_fixed: 0 });
    expect(await json(await f.inspect(desk, await noUid(uid, 3)))).toMatchObject({
      state: 'bound',
      assurance: 'secure',
    });
    const basic = { uid: uid7(), tech: 'a' as const, source: 'native' as const };
    expect(await json(await f.inspect(desk, basic))).toMatchObject({
      state: 'new',
      assurance: 'basic',
    });
  });
});

describe('a fixed-ID tag at the door', () => {
  const at = (door: { headers: Record<string, string> }, tag: unknown) =>
    f.kit
      .post(door.headers, '/actions', {
        idempotencyKey: key(),
        input: { tag, method: 'nfc' },
        clientTs: f.kit.clock.now(),
        actionId: 'auto',
      })
      .then(json);

  it('is learned from a read that names the ID, and then refuses a read without one and burns it', async () => {
    const { pass } = await f.pass();
    const uid = uid7();
    const { tagId } = await enrolledSunTag(f.kit, ks, uid, pass, 5);
    expect(await row(uid)).toMatchObject({ uid_fixed: 0 });
    const door = await f.door();
    // A tag enrolled without the flag is not yet checked: a read with the ID is admitted and marks it.
    expect(await at(door, await sunTap(ks, uid, 6))).toMatchObject({ kind: 'ok' });
    expect(await row(uid)).toMatchObject({ ctr: 6, uid_fixed: 1 });
    const relayed = await at(door, await noUid(uid, 9));
    expect(relayed).toMatchObject({ kind: 'refused', reason: 'tag_invalid' });
    expect(await sunCounter(f.kit, tagId)).toBe(9);
    expect(await row(uid)).toMatchObject({ uid_fixed: 1 });
  });
});
