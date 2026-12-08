import { describe, expect, it } from 'vitest';
import { CONFIG, fresh, run, seeDesk, T0, welcome } from './fixtures.test-support.ts';

const open = (kind: 'name_phone' | 'email' = 'name_phone') =>
  run(fresh(), [[T0, { type: 'open', to: 'lookup', kind }]]).state;
const sent = (state = open()) =>
  run(state, [
    [T0 + 1, { type: 'edit', value: 'Robles 4417' }],
    [T0 + 2, { type: 'lookupGo' }],
  ]);

describe('a lookup that was sent', () => {
  it('clears every field as it goes: the typed value rides on the effect only', () => {
    const { state, effects } = sent();
    expect(state.screen).toMatchObject({ s: 'lookup', value: '', busy: true });
    expect(effects).toEqual([
      expect.objectContaining({ t: 'lookup', value: 'Robles 4417', epoch: state.epoch }),
    ]);
  });

  it('a real miss comes back to the form, empty, with the miss note and no desk slate', () => {
    const s = sent().state;
    const { state } = run(s, [
      [T0 + 3, { type: 'view', epoch: s.epoch, source: 'lookup', view: seeDesk }],
    ]);
    expect(state.screen).toEqual({
      s: 'lookup',
      kind: 'name_phone',
      direction: null,
      value: '',
      busy: false,
      missed: true,
    });
  });

  it('no match in a chooser is the same miss', () => {
    const s = sent().state;
    const { state } = run(s, [
      [
        T0 + 3,
        { type: 'view', epoch: s.epoch, source: 'lookup', view: { screen: 'choose', rows: [] } },
      ],
    ]);
    expect(state.screen).toMatchObject({ s: 'lookup', missed: true, value: '', busy: false });
  });

  it('a server or transport error is not a miss: it goes to the desk slate', () => {
    const s = sent().state;
    for (const kind of ['server', 'network'] as const) {
      const { state } = run(s, [
        [T0 + 3, { type: 'fail', epoch: s.epoch, source: 'lookup', kind }],
      ]);
      expect(state.screen).toMatchObject({ s: 'view', view: { screen: 'see_desk' } });
    }
  });

  it('the miss that engages the lock shows the paused screen, not the form', () => {
    let s = open();
    for (let i = 0; i < 3; i++) {
      s = run(s, [
        [T0 + 10 * i + 1, { type: 'edit', value: 'Robles 4417' }],
        [T0 + 10 * i + 2, { type: 'lookupGo' }],
      ]).state;
      s = run(s, [
        [T0 + 10 * i + 3, { type: 'view', epoch: s.epoch, source: 'lookup', view: seeDesk }],
      ]).state;
      if (i < 2) expect(s.screen).toMatchObject({ s: 'lookup', missed: true });
      if (i < 2) s = run(s, [[T0 + 10 * i + 4, { type: 'edit', value: '' }]]).state;
    }
    expect(s.screen).toMatchObject({ s: 'view', view: { screen: 'locked' } });
  });

  it('Try again (an edit) clears the miss', () => {
    const s = sent().state;
    const missed = run(s, [
      [T0 + 3, { type: 'view', epoch: s.epoch, source: 'lookup', view: seeDesk }],
    ]).state;
    const { state } = run(missed, [[T0 + 4, { type: 'edit', value: '' }]]);
    expect(state.screen).toMatchObject({ s: 'lookup', missed: false, busy: false });
  });
});

describe('a code that was sent', () => {
  const codeSent = () =>
    run(fresh(), [
      [T0, { type: 'open', to: 'code' }],
      [T0 + 1, { type: 'edit', value: 'H6K34V5J' }],
      [T0 + 2, { type: 'codeGo' }],
    ]);

  it('clears the cells as it goes, and a miss returns empty and failed', () => {
    const { state, effects } = codeSent();
    expect(state.screen).toMatchObject({ s: 'code', value: '', busy: true });
    expect(effects).toEqual([expect.objectContaining({ t: 'code', code: 'H6K34V5J' })]);
    const { state: after } = run(state, [
      [T0 + 3, { type: 'view', epoch: state.epoch, source: 'code', view: seeDesk }],
    ]);
    expect(after.screen).toEqual({ s: 'code', value: '', busy: false, failed: true });
  });

  it('a server error goes to the desk slate', () => {
    const { state } = codeSent();
    const { state: after } = run(state, [
      [T0 + 3, { type: 'fail', epoch: state.epoch, source: 'code', kind: 'server' }],
    ]);
    expect(after.screen).toMatchObject({ s: 'view', view: { screen: 'see_desk' } });
  });
});

describe('stale answers after the screen was wiped', () => {
  it('a lookup, code or confirm answer from an older epoch shows nothing', () => {
    const s = sent().state;
    const wiped = run(s, [[T0 + 3, { type: 'done' }]]).state;
    expect(wiped.screen.s).toBe('home');
    for (const source of ['lookup', 'code', 'confirm'] as const) {
      const a = run(wiped, [[T0 + 4, { type: 'view', epoch: s.epoch, source, view: welcome }]]);
      const b = run(wiped, [[T0 + 4, { type: 'fail', epoch: s.epoch, source, kind: 'server' }]]);
      expect(a.state.screen, source).toEqual({ s: 'home' });
      expect(b.state.screen, source).toEqual({ s: 'home' });
      expect(a.state.lock).toEqual(wiped.lock);
    }
  });
});

describe('idle while typing', () => {
  const { warnS, resetS } = CONFIG.idle;
  it('every key restarts the idle clock, and the wipe comes resetS after the last one', () => {
    const typed = run(open(), [[T0 + (warnS + 1) * 1000, { type: 'tick' }]]).state;
    expect(typed.idle.warning).toBe(true);
    const key = T0 + (warnS + 2) * 1000;
    const after = run(typed, [[key, { type: 'edit', value: 'R' }]]).state;
    expect(after.idle).toEqual({ lastInputAt: key, warning: false });
    const still = run(after, [[key + (resetS - 1) * 1000, { type: 'tick' }]]).state;
    expect(still.screen).toMatchObject({ s: 'lookup', value: 'R' });
    const wiped = run(still, [[key + resetS * 1000, { type: 'tick' }]]).state;
    expect(wiped.screen).toEqual({ s: 'home' });
  });
});
