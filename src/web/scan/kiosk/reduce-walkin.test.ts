import { describe, expect, it } from 'vitest';
import type { KioskView } from '../../../shared/contracts/scan-kiosk.ts';
import { fresh, run, T0, WALKIN_CONFIG, welcome } from './fixtures.test-support.ts';
import type { KioskEvent, KioskState } from './types.ts';

type In = Parameters<typeof run>[1][number][1];
let t = T0;
const at = (e: In): [number, In] => {
  t += 10;
  return [t, e];
};
const play = (state: KioskState, ...es: In[]) => run(state, es.map(at));

const details: In = {
  type: 'walkInEdit',
  patch: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
};
const agree = (v: string): In => ({
  type: 'walkInSign',
  versionId: v,
  patch: { agreed: true },
});
const typed = (v: string, typedName: string): In => ({
  type: 'walkInSign',
  versionId: v,
  patch: { typedName },
});
const walkin = (s: KioskState) => {
  if (s.screen.s !== 'walkin') throw new Error(`on ${s.screen.s}`);
  return s.screen;
};

/** Details, terms and the waiver signed, standing on Review. */
const toReview = (...extra: In[]) =>
  play(
    fresh(WALKIN_CONFIG),
    { type: 'open', to: 'walkin' },
    details,
    ...extra,
    { type: 'walkInNext' },
    agree('v-terms'),
    { type: 'walkInNext' },
    typed('v-waiver', 'ada  LOVELACE'),
    { type: 'walkInNext' },
  ).state;

describe('walk-in flow', () => {
  it('opens only when the kiosk offers it', () => {
    expect(play(fresh(), { type: 'open', to: 'walkin' }).state.screen).toEqual({ s: 'home' });
    expect(walkin(play(fresh(WALKIN_CONFIG), { type: 'open', to: 'walkin' }).state).i).toBe(0);
  });

  it('a badge read while the walk-in is sending changes nothing', () => {
    const sent = play(toReview(), { type: 'walkInGo', key: 'key-0000-9' }).state;
    const r = play(sent, { type: 'scan', code: 'P1', method: 'camera' });
    expect(r.state.screen.s).toBe('walkin');
    expect(r.effects.map((e) => e.t)).not.toContain('scan');
  });

  it('Next waits for the step to be ready', () => {
    const s = play(
      fresh(WALKIN_CONFIG),
      { type: 'open', to: 'walkin' },
      { type: 'walkInEdit', patch: { firstName: 'Ada' } },
      { type: 'walkInNext' },
    ).state;
    expect(walkin(s).i).toBe(0);
    const t2 = play(s, details, { type: 'walkInNext' }, { type: 'walkInNext' }).state;
    expect(walkin(t2).i).toBe(1);
  });

  it('self: sends one acceptance per agreement under the key', () => {
    const r = play(toReview(), { type: 'walkInGo', key: 'key-0000-1' });
    expect(walkin(r.state).sending).toBe(true);
    const fx = r.effects.find((e) => e.t === 'walkIn');
    expect(fx).toMatchObject({
      t: 'walkIn',
      body: {
        idempotencyKey: 'key-0000-1',
        details: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
        acceptances: [
          { versionId: 'v-terms', signerRole: 'self', typedName: 'Ada Lovelace' },
          { versionId: 'v-waiver', signerRole: 'self', typedName: 'ada  LOVELACE' },
        ],
      },
    });
    expect(JSON.stringify(fx)).not.toContain('hostId');
  });

  it('guardian: a minor name is required and rides on the guardian text', () => {
    const base = play(
      fresh(WALKIN_CONFIG),
      { type: 'open', to: 'walkin' },
      details,
      { type: 'walkInNext' },
      agree('v-terms'),
      { type: 'walkInNext' },
      typed('v-waiver', 'Ada Lovelace'),
      { type: 'walkInMinor', patch: { on: true } },
      { type: 'walkInNext' },
    ).state;
    expect(walkin(base).i).toBe(2);
    const go = play(
      base,
      { type: 'walkInMinor', patch: { name: 'Byron' } },
      { type: 'walkInNext' },
      { type: 'walkInGo', key: 'key-0000-2' },
    );
    const body = go.effects.find((e) => e.t === 'walkIn');
    expect(body).toMatchObject({
      body: {
        acceptances: [
          { versionId: 'v-terms', signerRole: 'self' },
          { versionId: 'v-waiver', signerRole: 'guardian', minorName: 'Byron' },
        ],
      },
    });
    expect(JSON.stringify(body)).not.toMatch(/"v-terms"[^}]*minorName/);
  });

  it('host picked sends hostId; none sends nothing', () => {
    const picked = play(
      fresh(WALKIN_CONFIG),
      { type: 'open', to: 'walkin' },
      { type: 'walkInHost', op: { is: 'open' } },
      { type: 'walkInHost', op: { is: 'query', value: 'gra' } },
      { type: 'walkInHost', op: { is: 'search' } },
    );
    expect(picked.effects).toContainEqual({ t: 'hosts', epoch: picked.state.epoch, q: 'gra' });
    const found = play(
      picked.state,
      {
        type: 'hostsFound',
        epoch: picked.state.epoch,
        q: 'gra',
        results: [{ id: 'h1', displayName: 'Grace Hopper' }],
      },
      { type: 'walkInHost', op: { is: 'pick', host: { id: 'h1', displayName: 'Grace Hopper' } } },
    ).state;
    expect(walkin(found).draft.hostId).toBe('h1');
    expect(walkin(found).picker).toBeNull();
    const review = play(
      found,
      details,
      { type: 'walkInNext' },
      agree('v-terms'),
      { type: 'walkInNext' },
      typed('v-waiver', 'Ada Lovelace'),
      { type: 'walkInNext' },
      { type: 'walkInGo', key: 'key-0000-3' },
    );
    expect(review.effects.find((e) => e.t === 'walkIn')).toMatchObject({
      body: { hostId: 'h1' },
    });
    const cleared = play(found, { type: 'walkInHost', op: { is: 'clear' } }).state;
    expect(walkin(cleared).draft.hostId).toBeUndefined();
  });

  it('a search under two letters, or a stale answer, does nothing', () => {
    const s = play(
      fresh(WALKIN_CONFIG),
      { type: 'open', to: 'walkin' },
      { type: 'walkInHost', op: { is: 'open' } },
      { type: 'walkInHost', op: { is: 'query', value: 'g' } },
    );
    expect(play(s.state, { type: 'walkInHost', op: { is: 'search' } }).effects).toEqual([]);
    const late = play(s.state, { type: 'hostsFound', epoch: 9, q: 'gra', results: [] }).state;
    expect(walkin(late).picker?.results).toBeNull();
  });

  it('a refusal goes to the see-desk screen', () => {
    const sent = play(toReview(), { type: 'walkInGo', key: 'key-0000-4' }).state;
    const r = play(sent, {
      type: 'fail',
      epoch: sent.epoch,
      source: 'walkin',
      kind: 'server',
    }).state;
    expect(r.screen).toMatchObject({ s: 'view', view: { screen: 'see_desk' } });
  });

  it('a lost response keeps the answers and retries under the same key', () => {
    const sent = play(toReview(), { type: 'walkInGo', key: 'key-0000-5' }).state;
    const lost = play(sent, {
      type: 'fail',
      epoch: sent.epoch,
      source: 'walkin',
      kind: 'network',
    }).state;
    const w = walkin(lost);
    expect(w).toMatchObject({ sending: false, failed: true });
    const again = play(
      { ...lost, net: { online: true, since: T0 } },
      { type: 'walkInGo', key: 'other-key-9' },
    );
    expect(again.effects.find((e) => e.t === 'walkIn')).toMatchObject({
      body: { idempotencyKey: 'key-0000-5' },
    });
    const reissued: KioskView = {
      ...welcome,
      handoff: { id: 'ho2', url: 'https://pass.example/h/ho2', expiresAt: T0 + 9e5 },
    };
    const done = play(again.state, {
      type: 'view',
      epoch: again.state.epoch,
      source: 'walkin',
      view: reissued,
    }).state;
    expect(done.screen).toMatchObject({ s: 'view', view: { handoff: { id: 'ho2' } } });
  });

  it('an edit after a lost response keeps the key, so a retry cannot issue a second pass', () => {
    const sent = play(toReview(), { type: 'walkInGo', key: 'key-0000-6' }).state;
    const lost = play(sent, {
      type: 'fail',
      epoch: sent.epoch,
      source: 'walkin',
      kind: 'network',
    }).state;
    const back = play(
      { ...lost, net: { online: true, since: T0 } },
      { type: 'walkInJump', i: 0 },
      { type: 'walkInEdit', patch: { phone: '555' } },
    ).state;
    expect(walkin(back).draft.idempotencyKey).toBe('key-0000-6');
  });

  it('locks the answers after a lost response, so a retry sends the same request', () => {
    const sent = play(toReview(), { type: 'walkInGo', key: 'key-0000-7' }).state;
    const lost = play(sent, {
      type: 'fail',
      epoch: sent.epoch,
      source: 'walkin',
      kind: 'network',
    }).state;
    const before = walkin(lost).draft;
    const after = play(
      { ...lost, net: { online: true, since: T0 } },
      { type: 'walkInBack' },
      { type: 'walkInEdit', patch: { phone: '555' } },
      { type: 'walkInHost', op: { is: 'clear' } },
    ).state;
    expect(walkin(after)).toMatchObject({ failed: true });
    expect(walkin(after).draft).toEqual(before);
  });

  it('searches need three letters and stop after five', () => {
    const open = play(
      fresh(WALKIN_CONFIG),
      { type: 'open', to: 'walkin' },
      { type: 'walkInHost', op: { is: 'open' } },
      { type: 'walkInHost', op: { is: 'query', value: 'gr' } },
      { type: 'walkInHost', op: { is: 'search' } },
    );
    expect(open.effects).toEqual([]);
    let s = play(open.state, { type: 'walkInHost', op: { is: 'query', value: 'gra' } }).state;
    for (let n = 0; n < 5; n++) {
      const step = play(s, { type: 'walkInHost', op: { is: 'search' } });
      expect(step.effects).toHaveLength(1);
      s = play(step.state, {
        type: 'hostsFound',
        epoch: step.state.epoch,
        q: 'gra',
        results: [],
      }).state;
    }
    expect(play(s, { type: 'walkInHost', op: { is: 'search' } }).effects).toEqual([]);
  });

  it('the search cap survives closing and reopening the walk-in, and lifts on the idle reset', () => {
    let s = play(
      fresh(WALKIN_CONFIG),
      { type: 'open', to: 'walkin' },
      { type: 'walkInHost', op: { is: 'open' } },
      { type: 'walkInHost', op: { is: 'query', value: 'gra' } },
    ).state;
    for (let n = 0; n < 5; n++) {
      const step = play(s, { type: 'walkInHost', op: { is: 'search' } });
      s = play(step.state, {
        type: 'hostsFound',
        epoch: step.state.epoch,
        q: 'gra',
        results: [],
      }).state;
    }
    s = play(s, { type: 'done' }, { type: 'open', to: 'walkin' }).state;
    expect(s.hostSearches).toBe(5);
    s = play(
      s,
      { type: 'walkInHost', op: { is: 'open' } },
      { type: 'walkInHost', op: { is: 'query', value: 'gra' } },
    ).state;
    expect(play(s, { type: 'walkInHost', op: { is: 'search' } }).effects).toEqual([]);
  });

  it('does not send offline', () => {
    const s = play(
      toReview(),
      { type: 'net', online: false },
      { type: 'walkInGo', key: 'key-0000-7' },
    );
    expect(s.effects.find((e) => e.t === 'walkIn')).toBeUndefined();
  });

  it('idle reset wipes every entered value', () => {
    const s = toReview({
      type: 'walkInSign',
      versionId: 'v-waiver',
      patch: { signature: 'SIGNATUREBYTES' },
    } as KioskEvent as In);
    const idle = play(s, { type: 'tick' }).state;
    const later = run(idle, [[T0 + 400_000, { type: 'tick' }]]).state;
    expect(later.screen).toEqual({ s: 'home' });
    expect(JSON.stringify(later)).not.toMatch(/Ada|Lovelace|ada@|SIGNATUREBYTES|Grace/);
  });
});
