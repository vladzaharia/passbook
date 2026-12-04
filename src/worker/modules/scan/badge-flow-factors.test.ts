import { beforeAll, describe, expect, it } from 'vitest';
import { ProblemSchema } from '../../../shared/contracts/common.ts';
import { formatRollingCode } from '../../../shared/rolling-code.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';
import { nextUid, tagRead } from './badge-resolve-test-fixtures.ts';
import { enrolledSunTag, sunCounter, sunKeyset, sunTap } from './sun-test-fixtures.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});

const MESSAGE = "This badge can't sign in here.";

async function refusedWith(res: Response, status: number, code: string) {
  expect(res.status).toBe(status);
  expect(ProblemSchema.parse(await res.json())).toMatchObject({ code });
}

describe('sign-in factors', () => {
  it('signs in by a pass scan code', async () => {
    await f.policy('low');
    const { staffId, read } = await f.person();
    const d = await f.device();
    expect((await f.badge(d, read)).status).toBe(200);
    expect(await f.bound(d)).toMatchObject({
      staff_id: staffId,
      staff_via: 'badge',
      staff_level: 'low',
      staff_step_level: null,
    });
  });

  it('signs in by a print code', async () => {
    await f.policy('low');
    const { pass, staffId } = await f.person();
    const code = await f.printOf(pass);
    const d = await f.device();
    expect((await f.badge(d, { code, method: 'camera' })).status).toBe(200);
    expect(await f.bound(d)).toMatchObject({ staff_id: staffId, staff_via: 'badge' });
  });

  it('signs in by a Basic tag at Low', async () => {
    await f.policy('low');
    const pass = await f.pass();
    const { uid } = await f.basicTag(pass, { boundAt: f.kit.clock.now() });
    const staffId = await f.linkTo(pass);
    const d = await f.device();
    expect((await f.badge(d, tagRead(uid))).status).toBe(200);
    expect(await f.bound(d)).toMatchObject({ staff_id: staffId, staff_level: 'low' });
  });

  it('signs in by a Secure tag at Medium and spends its counter', async () => {
    await f.policy('medium');
    const pass = await f.pass();
    const ks = await sunKeyset(f.kit, f.kit.org.id);
    const uid = nextUid('04c3');
    const { tagId } = await enrolledSunTag(f.kit, ks, uid, pass, 5);
    const staffId = await f.linkTo(pass);
    const d = await f.device();
    const res = await f.badge(d, { tag: await sunTap(ks, uid, 6), method: 'nfc' });
    expect(res.status).toBe(200);
    expect(await f.bound(d)).toMatchObject({ staff_id: staffId, staff_level: 'medium' });
    expect(await sunCounter(f.kit, tagId)).toBe(6);
    // The read named the fixed ID, so the tag is a fixed-ID tag now: a read without one is a relay, refused and used up.
    const { uid: _dropped, ...noUid } = await sunTap(ks, uid, 8);
    await refusedWith(
      await f.badge(await f.device(), { tag: noUid, method: 'nfc' }),
      403,
      'BADGE_NOT_ACCEPTED',
    );
    expect(await sunCounter(f.kit, tagId)).toBe(8);
  });

  it('refuses a Basic tag and a scan code when the sign-in minimum is Medium', async () => {
    await f.policy('medium');
    const { read } = await f.person();
    const d = await f.device();
    await refusedWith(await f.badge(d, read), 403, 'BADGE_NOT_ACCEPTED');
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it('refuses a rolling code on every credential channel while rolling is unavailable', async () => {
    await f.policy('low');
    await f.person();
    const d = await f.device();
    for (const channel of ['G', 'A', 'S'] as const) {
      const code = formatRollingCode(channel, 'A'.repeat(26), '12345678');
      await refusedWith(await f.badge(d, { code, method: 'camera' }), 403, 'BADGE_NOT_ACCEPTED');
    }
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it('refuses a W portal code before it is classified', async () => {
    await f.policy('low');
    const d = await f.device();
    const code = formatRollingCode('W', 'A'.repeat(26), '12345678');
    const res = await f.badge(d, { code, method: 'camera' });
    expect(res.status).toBe(422);
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it('refuses a member number as a code', async () => {
    await f.policy('low');
    const d = await f.device();
    await refusedWith(
      await f.badge(d, { code: 'M-000123', method: 'camera' }),
      403,
      'BADGE_NOT_ACCEPTED',
    );
  });

  it('refuses a lookup read, which is not a badge shape', async () => {
    await f.policy('low');
    const d = await f.device();
    const res = await f.badge(d, { lookup: 'Anna', method: 'camera' });
    expect(res.status).toBe(422);
  });

  it('refuses a linked pass while badges are off', async () => {
    await f.policy('low', false);
    const { read } = await f.person();
    const d = await f.device();
    await refusedWith(await f.badge(d, read), 403, 'BADGE_NOT_ACCEPTED');
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it('answers a refusal with the one message', async () => {
    await f.policy('low');
    const pass = await f.pass();
    const d = await f.device();
    const res = await f.badge(d, { code: pass.scanCode ?? '', method: 'camera' });
    expect(await res.json()).toMatchObject({ code: 'BADGE_NOT_ACCEPTED', detail: MESSAGE });
  });
});
