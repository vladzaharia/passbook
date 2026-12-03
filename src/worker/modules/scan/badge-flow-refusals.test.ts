import { beforeAll, describe, expect, it } from 'vitest';
import { ProblemSchema } from '../../../shared/contracts/common.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});

const MESSAGE = "This badge can't sign in here.";

describe('one refusal for every sign-in failure', () => {
  it('answers every cause with the same status, code and message', async () => {
    await f.policy('low');
    const d = await f.device();
    const unlinked = await f.pass();
    const foreign = await f.foreignPass();
    const reads = [
      { code: unlinked.scanCode ?? '', method: 'camera' },
      { code: foreign.scanCode ?? '', method: 'camera' },
      { code: 'M-000123', method: 'camera' },
      { code: 'ZZZZ-NOPE', method: 'camera' },
    ];
    const answers = [];
    for (const read of reads) {
      const res = await f.badge(d, read);
      answers.push({ status: res.status, body: ProblemSchema.parse(await res.json()) });
    }
    for (const a of answers) {
      expect(a.status).toBe(403);
      expect(a.body).toMatchObject({ code: 'BADGE_NOT_ACCEPTED', detail: MESSAGE });
    }
  });

  it('answers a linked person at too low a level exactly like an unlinked pass', async () => {
    await f.policy('high');
    const { read } = await f.person();
    const d = await f.device();
    const res = await f.badge(d, read);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'BADGE_NOT_ACCEPTED', detail: MESSAGE });
  });

  it('names no person, pass or email in a refusal', async () => {
    await f.policy('low');
    const { pass, staffId } = await f.person();
    await f.policy('low', false);
    const d = await f.device();
    const text = await (await f.badge(d, { code: pass.scanCode ?? '', method: 'camera' })).text();
    for (const secret of [staffId, pass.id, 'holder@example.com', pass.scanCode ?? 'x'])
      expect(text).not.toContain(secret);
  });

  it('names no person, pass or email in the PIN challenge answer', async () => {
    await f.policy('high');
    const { pass, staffId, read } = await f.person('482913');
    const d = await f.device();
    const res = await f.badge(d, read);
    expect(res.status).toBe(401);
    const raw = await res.text();
    for (const secret of [staffId, pass.id, 'holder@example.com', read.code])
      expect(raw).not.toContain(secret);
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(
      expect.arrayContaining(['challenge', 'code', 'expiresAt']),
    );
  });
});

describe('log hygiene', () => {
  it('logs no PIN, challenge, code or UID through a refusal, a challenge and a wrong PIN', async () => {
    await f.policy('high');
    const { read } = await f.person('482913');
    const d = await f.device();
    let challenge = '';
    const lines = await f.logged(async () => {
      await f.badge(d, { code: 'ZZZZ-NOPE', method: 'camera' });
      const asked = await f.body<{ challenge: string }>(await f.badge(d, read));
      challenge = asked.challenge;
      await f.badgePin(d, challenge, '111111');
      await f.badgePin(d, challenge, '482913');
    });
    expect(lines.length).toBeGreaterThan(0);
    const all = lines.join('\n');
    for (const secret of [challenge, read.code, '482913', '111111', 'ZZZZ-NOPE'])
      expect(all).not.toContain(secret);
  });

  it('logs no tag UID when a Basic tag is refused', async () => {
    await f.policy('low');
    const pass = await f.pass();
    const { uid } = await f.basicTag(pass);
    const d = await f.device();
    const lines = await f.logged(async () => {
      await f.badge(d, { tag: { uid, tech: 'a', source: 'native' }, method: 'nfc' });
    });
    expect(lines.join('\n')).not.toContain(uid);
  });
});

describe('read rate limit', () => {
  it('limits a device to 30 reads per window, a refusal included', async () => {
    await f.policy('low');
    const d = await f.device();
    const read = { code: 'ZZZZ-NOPE', method: 'camera' };
    for (let i = 0; i < 30; i++) expect((await f.badge(d, read)).status).toBe(403);
    expect((await f.badge(d, read)).status).toBe(429);
  });

  it('keeps the count per device and reopens it in the next window', async () => {
    await f.policy('low');
    const a = await f.device();
    const b = await f.device();
    const { read } = await f.person();
    for (let i = 0; i < 31; i++) await f.badge(a, { code: 'ZZZZ-NOPE', method: 'camera' });
    expect((await f.badge(a, read)).status).toBe(429);
    expect((await f.badge(b, read)).status).toBe(200);
    f.kit.clock.advance(10 * 60_000 + 1);
    expect((await f.badge(a, read)).status).toBe(200);
  });

  it('counts step-up reads on the same limit as sign-in reads', async () => {
    await f.policy('low');
    const { read } = await f.person('735102');
    const d = await f.device();
    expect((await f.badge(d, read)).status).toBe(200);
    for (let i = 0; i < 29; i++) await f.badge(d, { code: 'ZZZZ-NOPE', method: 'camera' });
    const res = await f.stepUp(d, { read });
    expect(res.status).toBe(429);
  });
});

describe('cross-org and cross-mode', () => {
  it('refuses a pass of another org on sign-in', async () => {
    await f.policy('low');
    const foreign = await f.foreignPass();
    const d = await f.device();
    const res = await f.badge(d, { code: foreign.scanCode ?? '', method: 'camera' });
    expect(res.status).toBe(403);
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it('refuses a Test-mode person on a Live device and the reverse', async () => {
    await f.policy('low');
    const testEvent = await f.kit.event({ mode: 'test', templateIds: [f.templateId] });
    const testDevice = await f.device({ mode: 'test', eventId: testEvent.id });
    const live = await f.person();
    const test = await f.linked('test');
    const liveDevice = await f.device();
    const testRead = { code: test.pass.scanCode ?? '', method: 'camera' };
    expect((await f.badge(liveDevice, testRead)).status).toBe(403);
    expect((await f.badge(testDevice, live.read)).status).toBe(403);
    expect((await f.badge(testDevice, testRead)).status).toBe(200);
  });

  it('refuses a challenge from a Live device on a Test device', async () => {
    await f.policy('high');
    const { read } = await f.person('482913');
    const live = await f.device();
    const testEvent = await f.kit.event({ mode: 'test', templateIds: [f.templateId] });
    const test = await f.device({ mode: 'test', eventId: testEvent.id });
    const { challenge } = await f.body<{ challenge: string }>(await f.badge(live, read));
    const res = await f.badgePin(test, challenge, '482913');
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'BADGE_CHALLENGE_INVALID' });
    expect((await f.bound(test)).staff_id).toBeNull();
  });

  it('refuses a step-up on a device that holds no binding', async () => {
    const testEvent = await f.kit.event({ mode: 'test', templateIds: [f.templateId] });
    const test = await f.device({ mode: 'test', eventId: testEvent.id });
    const res = await f.stepUp(test, { pin: '482913' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'STAFF_NOT_BOUND' });
  });
});
