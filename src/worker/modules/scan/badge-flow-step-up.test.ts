import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';
import { GESTURES, isGesture, wasPersonAct as nextMarked, personAct } from './step-gestures.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});

const PIN = '482913';
const MIN = 60_000;

/** A person with a PIN signed in at Low on a fresh device. */
async function signedIn() {
  await f.policy('low');
  const p = await f.person(PIN);
  const d = await f.device();
  expect((await f.badge(d, p.read)).status).toBe(200);
  return { ...p, d };
}

async function raised() {
  const s = await signedIn();
  expect((await f.stepUp(s.d, { pin: PIN })).status).toBe(200);
  return s;
}

describe('step-up request', () => {
  it('raises a Low binding to High with the personal PIN', async () => {
    const { d } = await signedIn();
    expect((await f.bound(d)).staff_step_level).toBeNull();
    expect((await f.stepUp(d, { pin: PIN })).status).toBe(200);
    expect(await f.bound(d)).toMatchObject({
      staff_level: 'low',
      staff_step_level: 'high',
      staff_step_seen_at: f.kit.clock.now(),
    });
  });

  it('refuses a step-up when nobody is signed in', async () => {
    const d = await f.device();
    const res = await f.stepUp(d, { pin: PIN });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'STAFF_NOT_BOUND' });
  });

  it('refuses a wrong PIN and leaves the level alone', async () => {
    const { d } = await signedIn();
    const res = await f.stepUp(d, { pin: '000000' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'PIN_INVALID' });
    expect((await f.bound(d)).staff_step_level).toBeNull();
  });

  it('raises by a read of the own badge with the PIN', async () => {
    const { d, read } = await signedIn();
    expect((await f.stepUp(d, { read, pin: PIN })).status).toBe(200);
    expect((await f.bound(d)).staff_step_level).toBe('high');
  });

  it('refuses a read of another person badge', async () => {
    const { d } = await signedIn();
    const other = await f.person(PIN);
    const res = await f.stepUp(d, { read: other.read, pin: PIN });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'BADGE_NOT_ACCEPTED' });
    expect((await f.bound(d)).staff_step_level).toBeNull();
  });

  it('asks for the PIN after a read of the own badge alone, then raises on the answer', async () => {
    const { d, read } = await signedIn();
    const asked = await f.stepUp(d, { read });
    expect(await asked.json()).toMatchObject({ code: 'BADGE_PIN_REQUIRED' });
    const { challenge } = await f.body<{ challenge: string }>(await f.stepUp(d, { read }));
    expect((await f.stepUp(d, { challenge, pin: PIN })).status).toBe(200);
    expect((await f.bound(d)).staff_step_level).toBe('high');
  });

  it('answers a read at High with nothing higher to confirm', async () => {
    const { d, read } = await raised();
    const res = await f.stepUp(d, { read });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'LEVEL_TOO_LOW' });
  });
});

describe('step-up lifetime', () => {
  it('survives user actions', async () => {
    const { d, read } = await raised();
    for (let i = 0; i < 2; i++) {
      f.kit.clock.advance(10 * MIN);
      expect((await f.act(d)).status).toBe(200);
    }
    expect((await f.stepUp(d, { read })).status).toBe(403);
  });

  it('lapses under 15 minutes of GET polling', async () => {
    const { d, read } = await raised();
    for (let i = 0; i < 3; i++) {
      f.kit.clock.advance(6 * MIN);
      expect((await f.session(d)).status).toBe(200);
    }
    const asked = await f.stepUp(d, { read });
    expect(await asked.json()).toMatchObject({ code: 'BADGE_PIN_REQUIRED' });
  });

  it('is not extended by a poll', async () => {
    const { d } = await raised();
    const seen = (await f.bound(d)).staff_step_seen_at;
    f.kit.clock.advance(5 * MIN);
    expect((await f.poll(d)).status).toBe(200);
    expect((await f.bound(d)).staff_step_seen_at).toBe(seen);
  });

  it('is extended by a user action', async () => {
    const { d } = await raised();
    const seen = (await f.bound(d)).staff_step_seen_at ?? 0;
    f.kit.clock.advance(5 * MIN);
    await f.act(d);
    expect((await f.bound(d)).staff_step_seen_at).toBeGreaterThan(seen);
  });

  it('is not extended by a refused action', async () => {
    const { d } = await raised();
    const seen = (await f.bound(d)).staff_step_seen_at;
    f.kit.clock.advance(5 * MIN);
    expect((await f.badAct(d)).status).toBe(422);
    expect((await f.bound(d)).staff_step_seen_at).toBe(seen);
  });

  it('lapses under draft resends every 15 seconds', async () => {
    const { d, read } = await raised();
    await run(f.db, 'UPDATE scanners SET staff_step_seen_at = ? WHERE id = ?', [
      f.kit.clock.now() - 14 * MIN,
      d.id,
    ]);
    for (let i = 0; i < 9; i++) {
      f.kit.clock.advance(15_000);
      expect((await f.draft(d)).status).toBeLessThan(500);
    }
    const asked = await f.stepUp(d, { read });
    expect(await asked.json()).toMatchObject({ code: 'BADGE_PIN_REQUIRED' });
  });

  it('counts only listed gestures: a route that is not listed never extends', () => {
    expect(isGesture('PUT', '/api/v1/scan/draft')).toBe(false);
    expect(isGesture('POST', '/api/v1/scan/device')).toBe(false);
    expect(isGesture('POST', '/api/v1/scan/batch')).toBe(false);
    expect(isGesture('POST', '/api/v1/scan/resolve')).toBe(false);
    expect(isGesture('POST', '/api/v1/scan/kiosk/lookup')).toBe(false);
    expect(isGesture('POST', '/api/v1/scan/kiosk/staff/lookup')).toBe(false);
    expect(isGesture('POST', '/api/v1/scan/lookup/more')).toBe(false);
    expect(isGesture('POST', '/api/v1/scan/lookup')).toBe(true);
    expect(isGesture('GET', '/api/v1/scan/lookup')).toBe(false);
  });

  it('lists only routes that exist', () => {
    const routes = new Set(f.app.routes.map((r) => `${r.method} ${r.path}`));
    for (const [method, template] of GESTURES)
      expect(routes.has(`${method} /api/v1/scan${template}`), `${method} ${template}`).toBe(true);
  });

  /** Backdates the idle clock so any stamp shows as a move. */
  const aged = async (d: { id: string }) => {
    const seen = f.kit.clock.now() - 5 * MIN;
    await run(f.db, 'UPDATE scanners SET staff_step_seen_at = ? WHERE id = ?', [seen, d.id]);
    return seen;
  };

  it('a kiosk lookup does not extend a staff step-up', async () => {
    const { d } = await raised();
    const seen = await aged(d);
    await f.post(d, '/kiosk/lookup', { q: 'example' });
    expect((await f.bound(d)).staff_step_seen_at).toBe(seen);
  });

  it('a first-time manual act extends; an auto act and a resent key do not', async () => {
    const { d } = await raised();
    const seen = await aged(d);
    expect((await f.scanAct(d, { actionId: 'auto' })).status).toBe(200);
    expect((await f.bound(d)).staff_step_seen_at).toBe(seen);
    const pass = await f.kit.scanPass(f.templateId);
    const key = f.kit.fx.ids.id();
    expect((await f.scanAct(d, { pass, key })).status).toBe(200);
    expect((await f.bound(d)).staff_step_seen_at).toBeGreaterThan(seen);
    const again = await aged(d);
    expect((await f.scanAct(d, { pass, key })).status).toBe(200);
    expect((await f.bound(d)).staff_step_seen_at).toBe(again);
  });

  it('personAct marks a manual first-time act and never an auto act, an approval or a replay', () => {
    const mark = (req: { actionId: string; approval?: unknown }, replay = false) => {
      const c = {};
      personAct(c, req, { replay });
      return nextMarked(c);
    };
    expect(mark({ actionId: 'check_in' })).toBe(true);
    expect(mark({ actionId: 'auto' })).toBe(false);
    expect(mark({ actionId: 'check_in', approval: { pin: '1' } })).toBe(false);
    expect(mark({ actionId: 'check_in' }, true)).toBe(false);
  });

  it('drops after 15 minutes without a user action while the binding stays', async () => {
    const { d, read, staffId } = await raised();
    await run(f.db, 'UPDATE scanners SET staff_step_seen_at = ? WHERE id = ?', [
      f.kit.clock.now() - 16 * MIN,
      d.id,
    ]);
    expect((await f.session(d)).status).toBe(200);
    expect((await f.bound(d)).staff_id).toBe(staffId);
    const asked = await f.stepUp(d, { read });
    expect(await asked.json()).toMatchObject({ code: 'BADGE_PIN_REQUIRED' });
  });

  it('ends with the binding at the absolute limit', async () => {
    const { d } = await raised();
    await run(f.db, 'UPDATE scanners SET staff_until = ? WHERE id = ?', [
      f.kit.clock.now() - 1,
      d.id,
    ]);
    await f.session(d);
    expect(await f.bound(d)).toMatchObject({ staff_id: null, staff_step_level: null });
  });

  it('is not visible from another device of the same person', async () => {
    const { read } = await raised();
    const other = await f.device();
    expect((await f.badge(other, read)).status).toBe(200);
    expect(await f.bound(other)).toMatchObject({ staff_level: 'low', staff_step_level: null });
  });

  it('is cleared by sign-out and not carried to the next sign-in', async () => {
    const { d, read } = await raised();
    expect((await f.signOut(d)).status).toBeLessThan(300);
    expect(await f.bound(d)).toMatchObject({
      staff_id: null,
      staff_via: null,
      staff_badge_id: null,
      staff_level: null,
      staff_step_level: null,
      staff_step_seen_at: null,
    });
    expect((await f.badge(d, read)).status).toBe(200);
    expect((await f.bound(d)).staff_step_level).toBeNull();
  });
});

describe('session deadline', () => {
  it('GET /session carries the deadline: absent before, last gesture plus 15 minutes, moved by an action', async () => {
    const { d } = await signedIn();
    const assurance = async () =>
      (
        await f.body<{ staff: { assurance: { stepLevel?: string; stepUntil?: number } } }>(
          await f.session(d),
        )
      ).staff.assurance;
    expect((await assurance()).stepUntil).toBeUndefined();
    expect((await f.stepUp(d, { pin: PIN })).status).toBe(200);
    const raisedAt = f.kit.clock.now();
    expect(await assurance()).toMatchObject({ stepLevel: 'high', stepUntil: raisedAt + 15 * MIN });
    f.kit.clock.advance(5 * MIN);
    expect((await assurance()).stepUntil).toBe(raisedAt + 15 * MIN);
    expect((await f.act(d)).status).toBe(200);
    expect((await assurance()).stepUntil).toBe(f.kit.clock.now() + 15 * MIN);
  });
});
