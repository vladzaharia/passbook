import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { formatRollingCode } from '../../../shared/rolling-code.ts';
import { run } from '../../platform/db.ts';
import { nextUid, type ResolveKit, resolveKit, tagRead } from './badge-resolve-test-fixtures.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { enrolledSunTag, sunKeyset, sunTap } from './sun-test-fixtures.ts';
import { codeOf, setPass } from './test-kit.ts';

let bk: ResolveKit;
beforeAll(async () => {
  bk = await resolveKit();
});

const resolve: ResolveKit['resolve'] = (...args) => bk.resolve(...args);
const linked = (mode?: 'live' | 'test') => bk.linked(mode);
const printOf: ResolveKit['printOf'] = (pass) => bk.printOf(pass);
const basicTag = async (pass: Parameters<ResolveKit['basicTag']>[0], userId?: string) =>
  (await bk.basicTag(pass, userId ? { userId } : {})).uid;
const HANDLE = 'A'.repeat(26);

describe('each read kind', () => {
  it('a scan code is static', async () => {
    const { pass, staffId } = await linked();
    expect(await resolve(codeOf(pass))).toMatchObject({
      ok: true,
      factor: 'static',
      staffId,
      passId: pass.id,
      commit: { sun: null, linkId: expect.any(String), staffId },
    });
  });

  it('a scan code read by a wedge, with a trailing CR and lowercase, is the same static badge', async () => {
    const { pass } = await linked();
    const read = { code: `${(pass.scanCode ?? '').toLowerCase()}\r`, method: 'wedge' };
    expect(await resolve(read)).toMatchObject({ ok: true, factor: 'static', passId: pass.id });
  });

  it('a print code is printed', async () => {
    const { pass, staffId } = await linked();
    const code = await printOf(pass);
    expect(await resolve({ code, method: 'camera' })).toMatchObject({
      ok: true,
      factor: 'printed',
      staffId,
    });
  });

  it('a voided print is inactive', async () => {
    const { pass } = await linked();
    const code = await printOf(pass);
    await run(bk.db, "UPDATE pass_prints SET status = 'voided', voided_at = 1 WHERE pass_id = ?", [
      pass.id,
    ]);
    expect(await resolve({ code, method: 'camera' })).toEqual({
      ok: false,
      code: 'BADGE_INACTIVE',
      cause: 'print_inactive',
    });
  });

  it('a Basic tag bound to the pass is basic-nfc', async () => {
    // Bound before the link, so the link accepts it (BL7: only accepted bindings count).
    const pass = await bk.pass({ holderEmail: 'holder@example.com' });
    const uid = await basicTag(pass);
    const staffId = await bk.linkTo(pass);
    expect(await resolve(tagRead(uid))).toMatchObject({ ok: true, factor: 'basic-nfc', staffId });
  });

  it('a Basic tag bound to the person reaches their one linked pass', async () => {
    const user = (await makeUser(bk.kit.fx)).id;
    // The owner is set before the link: a holder change ends a link (BL3).
    const pass = await bk.pass({ holderEmail: `${user}@example.com` });
    await setPass(bk.kit, pass.id, 'owner_user_id = ?', [user]);
    const uid = await basicTag(pass, user);
    await bk.linkTo(pass);
    expect(await resolve(tagRead(uid))).toMatchObject({ ok: true, passId: pass.id });
  });

  it('a Secure tag is secure-nfc and hands its counter to the commit', async () => {
    const pass = await bk.pass();
    const ks = await sunKeyset(bk.kit, bk.kit.org.id);
    const uid = nextUid('04c3');
    await enrolledSunTag(bk.kit, ks, uid, pass, 5);
    const staffId = await bk.linkTo(pass);
    const result = await resolve({ tag: await sunTap(ks, uid, 6), method: 'nfc' });
    expect(result).toMatchObject({ ok: true, factor: 'secure-nfc', staffId });
    expect(result.ok && result.factor === 'secure-nfc' && result.commit.sun.seen.ctr).toBe(6);
    // A replayed counter is refused: the read is not newer than the tag's.
    expect(await resolve({ tag: await sunTap(ks, uid, 5), method: 'nfc' })).toMatchObject({
      ok: false,
      cause: 'tag_refused',
    });
  });

  it('NDEF text carrying a scan code is a static read', async () => {
    const { pass } = await linked();
    const read = {
      tag: { tech: 'a', source: 'native', ndef: { type: 'T', value: pass.scanCode } },
    };
    expect(await resolve({ ...read, method: 'nfc' })).toMatchObject({ ok: true, factor: 'static' });
  });

  it('a rolling G code of no pass is not found', async () => {
    const read = { code: formatRollingCode('G', HANDLE, '12345678'), method: 'camera' };
    expect(await resolve(read)).toEqual({
      ok: false,
      code: 'BADGE_NOT_ACCEPTED',
      cause: 'not_found',
    });
  });

  it('a live rolling G code is a rolling factor; the same step again is used', async () => {
    const { pass } = await linked();
    const seeded = await seedRolling(bk.kit, pass);
    const read = { code: await seeded.code('G'), method: 'camera' };
    expect(await resolve(read)).toMatchObject({ ok: true, factor: 'rolling', passId: pass.id });
    await run(
      bk.kit.env.DB,
      'INSERT INTO pass_rolling_marks (pass_id, channel, step) VALUES (?, ?, ?)',
      [pass.id, 'G', seeded.stepAt('G', bk.kit.clock.now())],
    );
    expect(await resolve(read)).toEqual({
      ok: false,
      code: 'BADGE_CODE_USED',
      cause: 'rolling_used',
    });
  });

  it('a spent step of a pass with no badge link gives no hint', async () => {
    const pass = await bk.pass();
    const seeded = await seedRolling(bk.kit, pass);
    await run(
      bk.kit.env.DB,
      'INSERT INTO pass_rolling_marks (pass_id, channel, step) VALUES (?, ?, ?)',
      [pass.id, 'G', seeded.stepAt('G', bk.kit.clock.now())],
    );
    expect(await resolve({ code: await seeded.code('G'), method: 'camera' })).toMatchObject({
      ok: false,
      code: 'BADGE_NOT_ACCEPTED',
      cause: 'not_linked',
    });
  });
});

describe('never a badge', () => {
  const W = formatRollingCode('W', HANDLE, '12345678');
  it.each([
    ['the portal W code', { code: W, method: 'camera' }],
    ['a lowercase W code', { code: W.toLowerCase(), method: 'wedge' }],
    ['a W code with an AIM prefix', { code: `]Q1${W}`, method: 'wedge' }],
    ['a W code inside a link', { code: `https://passbook.mobile/x?c=${W}`, method: 'camera' }],
  ])('%s', async (_, read) => {
    expect(await resolve(read)).toEqual({
      ok: false,
      code: 'BADGE_NOT_ACCEPTED',
      cause: 'portal_code',
    });
  });

  it('a member number, a lookup, a pass id and a serial are refused unread', async () => {
    const pass = await bk.pass();
    for (const read of [
      { code: '100234', method: 'camera' },
      { lookup: '100234', method: 'camera' },
      { passId: pass.id, method: 'camera' },
      { code: pass.id, method: 'camera' },
      { code: pass.serial, method: 'camera' },
      { query: 'Anna', method: 'camera' },
      null,
    ])
      expect(await resolve(read)).toEqual({
        ok: false,
        code: 'BADGE_NOT_ACCEPTED',
        cause: 'not_badge',
      });
  });

  it('a read while badges are off', async () => {
    const { pass } = await linked();
    expect(await resolve(codeOf(pass), {}, { ...bk.ON, policy: { enabled: false } })).toMatchObject(
      {
        ok: false,
        cause: 'badges_off',
      },
    );
  });
});

describe('inactive and unlinked', () => {
  it.each([
    ['voided', "status = 'voided'", []],
    ['removed', 'removed_at = ?', [1]],
    ['deleted', 'deleted_at = ?', [1]],
    ['quarantined', 'test_data_quarantined = 1', []],
  ] as const)('a %s pass is inactive', async (_, set, params) => {
    const { pass } = await linked();
    await setPass(bk.kit, pass.id, set, [...params]);
    expect(await resolve(codeOf(pass))).toEqual({
      ok: false,
      code: 'BADGE_INACTIVE',
      cause: 'pass_inactive',
    });
  });

  it.each([
    ['expired', "json_set(pass_json, '$.expirationDate', '2020-01-01T00:00:00Z')"],
    ['voided in its pass.json', "json_set(pass_json, '$.voided', json('true'))"],
  ])('a pass %s is inactive', async (_, json) => {
    const { pass } = await linked();
    await run(bk.db, `UPDATE pass_versions SET pass_json = ${json} WHERE pass_id = ?`, [pass.id]);
    expect(await resolve(codeOf(pass))).toMatchObject({ ok: false, code: 'BADGE_INACTIVE' });
  });

  it('an unlinked pass, an ended link and a disabled staff member are refused', async () => {
    const pass = await bk.pass();
    expect(await resolve(codeOf(pass))).toMatchObject({ cause: 'not_linked' });
    const { pass: ended, staffId } = await linked();
    const link = await bk.kit.ctx.env.DB.prepare(
      'SELECT id FROM scan_staff_badges WHERE pass_id = ?',
    )
      .bind(ended.id)
      .first<{ id: string }>();
    await bk.end(link?.id ?? '', 'unlinked', bk.kit.clock.now());
    expect(await resolve(codeOf(ended))).toMatchObject({ cause: 'not_linked' });
    const { pass: off, staffId: offStaff } = await linked();
    await run(bk.db, 'UPDATE scan_staff SET disabled_at = 1 WHERE id = ?', [offStaff]);
    expect(await resolve(codeOf(off))).toMatchObject({ cause: 'staff_inactive' });
    expect(staffId).not.toBe(offStaff);
  });

  it('a refusal says nothing of the holder, the pass or the staff member', async () => {
    const { pass, staffId } = await linked();
    await setPass(bk.kit, pass.id, "status = 'voided'", []);
    const text = JSON.stringify(await resolve(codeOf(pass)));
    for (const secret of [pass.id, staffId, 'holder@example.com', 'Anna', pass.scanCode ?? ''])
      expect(text).not.toContain(secret);
  });
});

describe('tenant and mode fence', () => {
  it("another org's linked pass is not found from this org, and this org's from another", async () => {
    const foreign = await bk.foreignPass();
    const staff = await bk.foreignStaff();
    expect((await bk.link(staff.id, foreign.id, { orgId: foreign.orgId })).ok).toBe(true);
    expect(await resolve(codeOf(foreign))).toMatchObject({ ok: false, cause: 'not_found' });
    const { pass } = await linked();
    expect(await resolve(codeOf(pass), { orgId: foreign.orgId })).toMatchObject({
      ok: false,
      cause: 'not_found',
    });
  });

  it('a Test pass is not found from a Live device, and a Live pass not from a Test one', async () => {
    const { pass: test } = await linked('test');
    expect(await resolve(codeOf(test))).toMatchObject({ ok: false, cause: 'not_found' });
    expect(await resolve(codeOf(test), { mode: 'test' })).toMatchObject({ ok: true });
    const { pass: live } = await linked();
    expect(await resolve(codeOf(live), { mode: 'test' })).toMatchObject({
      ok: false,
      cause: 'not_found',
    });
  });

  it("another org's print code and tag are not found", async () => {
    const { pass } = await linked();
    const code = await printOf(pass);
    const uid = await basicTag(pass);
    const other = { orgId: (await bk.foreignPass()).orgId };
    expect(await resolve({ code, method: 'camera' }, other)).toMatchObject({ ok: false });
    expect(await resolve(tagRead(uid), other)).toMatchObject({ ok: false, cause: 'not_found' });
    expect(await resolve(tagRead(uid), { mode: 'test' })).toMatchObject({ ok: false });
  });
});
