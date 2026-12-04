import { beforeEach, describe, expect, it } from 'vitest';
import { type Bo7Kit, bo7Kit } from './badge-bo7-fixtures.ts';

interface Onboarding {
  state: string;
  invitedAt: number | null;
  inviteCount: number;
  pinSetAt: number | null;
  wallet: { devices: number; takeovers: number; google: boolean };
  firstSignInAt: number | null;
  review: boolean;
}
interface BadgeRead {
  id: string;
  onboarding: Onboarding;
}

let t: Bo7Kit;
let live: { id: string; passId: string };
let test: { id: string; passId: string };

/** One person, a Live badge with everything done and a Test badge with nothing. */
beforeEach(async () => {
  t = await bo7Kit();
  const linked = await t.k.link();
  live = { id: linked.body.id, passId: linked.passId };
  test = await t.testBadge();
  await t.k.setPin('FRAGMENT-a');
  await t.googleSave(live.passId);
  await t.firstSignIn(live.passId, live.id);
  await t.audit('scan_staff.badge_invite', live.id);
  await t.audit('scan_staff.badge_pin_not_me', live.id);
  t.k.b.kit.clock.advance(1000);
});

const list = async (mode: 'live' | 'test') => {
  const res = await t.asSession(mode, 'GET', 'badges');
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: BadgeRead[] }).items;
};

describe('onboarding reads by mode', () => {
  it('shows the Live badge every Live fact, so the Test absences mean something', async () => {
    const items = await list('live');
    expect(items.map((i) => i.id)).toEqual([live.id]);
    const o = items[0]?.onboarding;
    expect(o?.state).toBe('review');
    expect(o?.pinSetAt).not.toBeNull();
    expect(o?.inviteCount).toBe(2);
    expect(o?.firstSignInAt).not.toBeNull();
    expect(o?.wallet.google).toBe(true);
    expect(o?.review).toBe(true);
  });

  it('shows the Test badge none of the Live PIN, invites, first sign-in, wallet or review', async () => {
    const items = await list('test');
    expect(items.map((i) => i.id)).toEqual([test.id]);
    const o = items[0]?.onboarding;
    expect(o).toMatchObject({
      pinSetAt: null,
      inviteCount: 0,
      invitedAt: null,
      firstSignInAt: null,
      wallet: { devices: 0, takeovers: 0, google: false },
      review: false,
    });
    expect(['pin_set', 'ready', 'review']).not.toContain(o?.state);
  });

  it('reads one badge the same way, and refuses to read a badge from the other mode', async () => {
    const one = await t.asSession('test', 'GET', `badges/${test.id}`);
    expect(one.status).toBe(200);
    expect(((await one.json()) as BadgeRead).onboarding.pinSetAt).toBeNull();
    expect((await t.asSession('test', 'GET', `badges/${live.id}`)).status).toBe(404);
    expect((await t.asSession('live', 'GET', `badges/${test.id}`)).status).toBe(404);
  });

  it('gives the staff list a badgeState per mode that never borrows the other mode', async () => {
    const stateIn = async (mode: 'live' | 'test') => {
      const res = await t.req(t.session(mode), 'GET', t.q('scan-staff'));
      expect(res.status).toBe(200);
      const items = ((await res.json()) as { items: { id: string; badgeState: string }[] }).items;
      return items.find((i) => i.id === t.k.staffId)?.badgeState;
    };
    expect(await stateIn('live')).toBe('review');
    const testState = await stateIn('test');
    expect(testState).toBeDefined();
    expect(['pin_set', 'ready', 'review']).not.toContain(testState);
  });

  it('gives a key the same split: a Test key reads Test state, a Live key reads Live', async () => {
    const asTest = await t.asKey(['scanning:read'], 'GET', 'badges', { mode: 'test' });
    expect(asTest.status).toBe(200);
    const testItems = ((await asTest.json()) as { items: BadgeRead[] }).items;
    expect(testItems.map((i) => i.id)).toEqual([test.id]);
    expect(testItems[0]?.onboarding.pinSetAt).toBeNull();
    const asLive = await t.asKey(['scanning:read'], 'GET', 'badges');
    const liveItems = ((await asLive.json()) as { items: BadgeRead[] }).items;
    expect(liveItems.map((i) => i.id)).toEqual([live.id]);
    expect(liveItems[0]?.onboarding.pinSetAt).not.toBeNull();
  });
});

describe('Test badge writes beside a Live PIN', () => {
  it('invites a Test badge although the person has a Live PIN', async () => {
    const res = await t.asSession('test', 'POST', `badges/${test.id}/invite`);
    expect(res.status).toBe(200);
    const [after] = await list('test');
    expect(after?.onboarding.inviteCount).toBe(1);
    expect(after?.onboarding.state).not.toBe('ready');
    // The Live read did not move.
    expect((await list('live'))[0]?.onboarding.inviteCount).toBe(2);
  });

  it('never lets a Live session invite the Test badge', async () => {
    expect((await t.asSession('live', 'POST', `badges/${test.id}/invite`)).status).toBe(404);
  });
});
