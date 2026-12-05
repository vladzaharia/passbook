import { describe, expect, it } from 'vitest';
import {
  CONFIG,
  fresh,
  run,
  seeDesk,
  T0,
  WALKIN_CONFIG,
  welcome,
} from './fixtures.test-support.ts';
import { entriesOf, heartbeatScreen, nextDeadline, offlineDesk } from './reduce.ts';
import { KIOSK_TIMING as T } from './timing.ts';

const scan = { type: 'scan', code: 'ABC', method: 'camera' } as const;

describe('idle', () => {
  it('warns then resets at the configured times, wiping the screen', () => {
    const open = run(fresh(), [[T0, { type: 'open', to: 'code' }]]).state;
    expect(open.screen.s).toBe('code');
    const warned = run(open, [[T0 + 20_000, { type: 'tick' }]]).state;
    expect(warned.idle.warning).toBe(true);
    expect(warned.screen.s).toBe('code');
    const reset = run(warned, [[T0 + 30_000, { type: 'tick' }]]).state;
    expect(reset.screen).toEqual({ s: 'home' });
    expect(reset.epoch).toBeGreaterThan(open.epoch);
  });

  it('ticks every second while the warning counts down, so the clock in state moves', () => {
    const open = run(fresh(), [[T0, { type: 'open', to: 'code' }]]).state;
    const warned = run(open, [[T0 + 20_000, { type: 'tick' }]]).state;
    expect(nextDeadline(warned)).toBe(T0 + 21_000);
    const next = run(warned, [[T0 + 21_000, { type: 'tick' }]]).state;
    expect(next.now).toBe(T0 + 21_000);
    expect(nextDeadline(next)).toBe(T0 + 22_000);
  });

  it('restarts on input', () => {
    const open = run(fresh(), [
      [T0, { type: 'open', to: 'code' }],
      [T0 + 19_000, { type: 'edit', value: 'x' }],
      [T0 + 30_000, { type: 'tick' }],
    ]).state;
    expect(open.screen.s).toBe('code');
    expect(open.idle.warning).toBe(false);
  });

  it('does not run on home, while checking, or while a plain help request waits', () => {
    expect(nextDeadline(fresh())).toBeNull();
    const help = run(fresh(), [[T0, { type: 'open', to: 'help' }]]).state;
    const raised = run(help, [
      [
        T0 + 100,
        {
          type: 'helpRaised',
          epoch: help.epoch,
          view: { id: 'h1', state: 'open', expiresAt: T0 + 9e6, onTheWay: false },
        },
      ],
      [T0 + 400_000, { type: 'tick' }],
    ]).state;
    expect(raised.screen.s).toBe('help');
  });
});

describe('holds', () => {
  it('a welcome holds 4 s, a see-desk 8 s, a handoff 30 s', () => {
    const mk = (view: object) =>
      run(fresh(), [
        [T0, scan],
        [T0 + 10, { type: 'view', epoch: 1, source: 'pass', view: view as never }],
      ]).state;
    expect(run(mk(welcome), [[T0 + 3_000, { type: 'tick' }]]).state.screen.s).toBe('view');
    expect(run(mk(welcome), [[T0 + 4_100, { type: 'tick' }]]).state.screen.s).toBe('home');
    expect(run(mk(seeDesk), [[T0 + 7_000, { type: 'tick' }]]).state.screen.s).toBe('view');
    expect(run(mk(seeDesk), [[T0 + 8_100, { type: 'tick' }]]).state.screen.s).toBe('home');
    const handoff = {
      screen: 'welcome',
      handoff: { id: 'ho1', url: 'https://x.test/h/t', expiresAt: T0 + 9e6 },
    };
    const held = mk(handoff);
    expect(run(held, [[T0 + 29_000, { type: 'tick' }]]).state.screen.s).toBe('view');
    const done = run(held, [[T0 + 30_100, { type: 'tick' }]]);
    expect(done.state.screen.s).toBe('home');
    expect(done.effects).toContainEqual({ t: 'handoffRevoke', id: 'ho1' });
  });

  it('shows Checking only after 300 ms', () => {
    const s = run(fresh(), [[T0, scan]]).state;
    expect(s.screen).toMatchObject({ s: 'checking', visible: false });
    expect(run(s, [[T0 + 299, { type: 'tick' }]]).state.screen).toMatchObject({ visible: false });
    expect(run(s, [[T0 + 300, { type: 'tick' }]]).state.screen).toMatchObject({ visible: true });
  });

  it('shows Opened on your phone for 3 s, then home', () => {
    const handoff = {
      screen: 'welcome',
      handoff: { id: 'ho1', url: 'https://x.test/h/t', expiresAt: T0 + 9e6 },
    } as const;
    const s = run(fresh(), [
      [T0, scan],
      [T0 + 10, { type: 'view', epoch: 1, source: 'pass', view: handoff }],
      [T0 + 5_000, { type: 'opened', id: 'ho1' }],
    ]).state;
    expect(s.screen.s).toBe('opened');
    const foreign = run(fresh(), [
      [T0, scan],
      [T0 + 10, { type: 'view', epoch: 1, source: 'pass', view: handoff }],
      [T0 + 5_000, { type: 'opened', id: 'other' }],
    ]).state;
    expect(foreign.screen.s).toBe('view');
    expect(run(s, [[T0 + 8_100, { type: 'tick' }]]).state.screen.s).toBe('home');
  });
});

describe('wipe', () => {
  it('drops a late answer to a request made before the reset', () => {
    const s = run(fresh(), [
      [T0, scan],
      [T0 + 1_000, { type: 'done' }],
      [T0 + 1_100, { type: 'view', epoch: 1, source: 'pass', view: welcome }],
    ]).state;
    expect(s.screen).toEqual({ s: 'home' });
  });

  it('holds no guest detail after Done', () => {
    const s = run(fresh(WALKIN_CONFIG), [
      [T0, { type: 'open', to: 'walkin' }],
      [T0 + 1, { type: 'walkInEdit', patch: { firstName: 'Zed', email: 'zed@example.com' } }],
      [T0 + 2, { type: 'done' }],
    ]).state;
    expect(JSON.stringify(s)).not.toMatch(/Zed|zed@/);
  });

  it('cancels a waiting help request on Done and on idle', () => {
    const open = run(fresh(), [[T0, { type: 'open', to: 'admit', scanId: 'sc1' }]]);
    const view = { id: 'h1', state: 'open', expiresAt: T0 + 9e6, onTheWay: false } as const;
    const waiting = run(open.state, [
      [T0 + 10, { type: 'helpRaised', epoch: open.state.epoch, view }],
    ]).state;
    const done = run(waiting, [[T0 + 20, { type: 'done' }]]);
    expect(done.effects).toContainEqual({ t: 'helpCancel', id: 'h1' });
    const idle = run(waiting, [[T0 + 31_000, { type: 'tick' }]]);
    expect(idle.effects).toContainEqual({ t: 'helpCancel', id: 'h1' });
  });

  it('a scan from the help screen cancels the admit request first', () => {
    const open = run(fresh(), [[T0, { type: 'open', to: 'admit', scanId: 'sc1' }]]);
    const view = { id: 'h1', state: 'open', expiresAt: T0 + 9e6, onTheWay: false } as const;
    const r = run(open.state, [
      [T0 + 10, { type: 'helpRaised', epoch: open.state.epoch, view }],
      [T0 + 20, scan],
    ]);
    expect(r.effects.map((e) => e.t)).toEqual(['helpCancel', 'scan']);
  });

  it('cancels a help request that was raised after the screen moved on', () => {
    const open = run(fresh(), [[T0, { type: 'open', to: 'help' }]]);
    const r = run(open.state, [
      [T0 + 5, { type: 'done' }],
      [
        T0 + 10,
        {
          type: 'helpRaised',
          epoch: open.state.epoch,
          view: { id: 'h9', state: 'open', expiresAt: T0 + 9e6, onTheWay: false },
        },
      ],
    ]);
    expect(r.effects).toContainEqual({ t: 'helpCancel', id: 'h9' });
  });
});

describe('admit redeem (K-D18)', () => {
  const approved = {
    id: 'h1',
    state: 'approved',
    expiresAt: T0 + 9e6,
    onTheWay: false,
    handle: 'hd1',
  } as const;
  const waiting = () => {
    const a = run(fresh(), [[T0, { type: 'open', to: 'admit', scanId: 'sc1' }]]).state;
    return run(a, [
      [
        T0 + 1,
        {
          type: 'helpRaised',
          epoch: a.epoch,
          view: { ...approved, state: 'open', handle: undefined },
        },
      ],
    ]).state;
  };

  it('redeems with the request id while its waiting screen is up', () => {
    const s = waiting();
    const r = run(s, [[T0 + 50, { type: 'helpView', epoch: s.epoch, view: approved }]]);
    expect(r.effects).toEqual([
      { t: 'confirm', epoch: s.epoch, handles: ['hd1'], requestId: 'h1' },
    ]);
  });

  it('keeps onTheWay once a view said so', () => {
    const s = waiting();
    const on = run(s, [
      [
        T0 + 20,
        {
          type: 'helpView',
          epoch: s.epoch,
          view: { ...approved, state: 'open', handle: undefined, onTheWay: true },
        },
      ],
    ]).state;
    const again = run(on, [
      [
        T0 + 30,
        {
          type: 'helpView',
          epoch: s.epoch,
          view: { ...approved, state: 'open', handle: undefined },
        },
      ],
    ]).state;
    expect(again.screen).toMatchObject({ s: 'help', onTheWay: true });
  });

  it('ignores an approval after the screen is gone, and keeps no handle', () => {
    const s = waiting();
    const home = run(s, [[T0 + 10, { type: 'done' }]]);
    const r = run(home.state, [[T0 + 50, { type: 'helpView', epoch: s.epoch, view: approved }]]);
    expect(r.effects).toEqual([]);
    expect(JSON.stringify(r.state)).not.toContain('hd1');
  });
});

describe('find me lock', () => {
  it('locks for 60 s after 3 misses, survives a reset, then lifts', () => {
    const s = run(fresh(), [
      [T0, { type: 'open', to: 'lookup', kind: 'email' }],
      [T0 + 1, { type: 'view', epoch: 1, source: 'lookup', view: seeDesk }],
      [T0 + 2, { type: 'view', epoch: 1, source: 'lookup', view: seeDesk }],
      [T0 + 3, { type: 'view', epoch: 1, source: 'lookup', view: seeDesk }],
      [T0 + 4, { type: 'done' }],
    ]).state;
    expect(s.lock.until).toBe(T0 + 3 + T.LOOKUP_LOCK);
    expect(entriesOf(s).findMe).toBe(false);
    expect(run(s, [[T0 + 10, { type: 'open', to: 'lookup', kind: 'email' }]]).state.screen.s).toBe(
      'home',
    );
    const later = run(s, [[T0 + 3 + T.LOOKUP_LOCK, { type: 'tick' }]]).state;
    expect(entriesOf(later).findMe).toBe(true);
  });

  it('a 429 hides find me for the retry-after, or 10 minutes', () => {
    const base = run(fresh(), [[T0, { type: 'open', to: 'lookup', kind: 'email' }]]).state;
    const a = run(base, [
      [T0 + 5, { type: 'fail', epoch: base.epoch, source: 'lookup', kind: 'rate' }],
    ]).state;
    expect(a.lock.until).toBe(T0 + 5 + T.LOOKUP_CAP_LOCK);
    expect(a.screen).toMatchObject({ s: 'view', view: { screen: 'see_desk' } });
  });
});

describe('429 on other requests', () => {
  it('does not lock find me for a rate-limited pass scan, and shows see desk', () => {
    const s = run(fresh(), [
      [T0, scan],
      [T0 + 5, { type: 'fail', epoch: 1, source: 'pass', kind: 'rate' }],
    ]).state;
    expect(s.lock.until).toBeNull();
    expect(s.screen).toMatchObject({ s: 'view', view: { screen: 'see_desk' } });
  });
});

describe('offline gating', () => {
  const offline = () => run(fresh(), [[T0, { type: 'net', online: false }]]).state;

  it('keeps the entries for the first 10 s, and a tap on one says see the desk', () => {
    const s = offline();
    expect(entriesOf({ ...s, now: T0 + 9_999 })).toMatchObject({ code: true, walkIn: true });
    const tapped = run(s, [[T0 + 1, { type: 'open', to: 'code' }]]).state.screen;
    expect(tapped).toMatchObject({ s: 'view', via: 'offline', view: { screen: 'see_desk' } });
  });

  it('hides find me, code, walk-in, leaving and the host picker after 10 s', () => {
    expect(entriesOf({ ...offline(), now: T0 + 10_000 })).toEqual({
      pass: true,
      findMe: false,
      code: false,
      walkIn: false,
      leaving: false,
      hostPicker: false,
    });
    const late = { ...offline(), now: T0 + 10_000 };
    expect(run(late, [[T0 + 10_001, { type: 'open', to: 'code' }]]).state.screen.s).toBe('home');
  });

  it('says see the desk after 10 s offline', () => {
    const s = offline();
    expect(offlineDesk({ ...s, now: T0 + 9_999 })).toBe(false);
    expect(offlineDesk({ ...s, now: T0 + 10_000 })).toBe(true);
  });

  it('answers a pass scan from the roster only when the policy qualifies', () => {
    const no = run(offline(), [[T0 + 1, scan]]);
    expect(no.effects).toEqual([]);
    expect(no.state.screen).toMatchObject({ s: 'view', view: { screen: 'see_desk' } });
    const q = run(offline(), [
      [T0 + 1, { type: 'roster', qualifies: true }],
      [T0 + 2, scan],
    ]);
    expect(q.effects).toEqual([
      { t: 'offlineScan', epoch: q.state.epoch, code: 'ABC', method: 'camera' },
    ]);
  });
});

describe('halt and heartbeat screen', () => {
  it('shows the server slate until it clears, and reports it', () => {
    const s = run(fresh(), [[T0, { type: 'halt', halt: 'paused' }]]).state;
    expect(heartbeatScreen(s)).toBe('paused');
    expect(run(s, [[T0 + 1, scan]]).effects).toEqual([]);
    expect(heartbeatScreen(run(s, [[T0 + 2, { type: 'halt', halt: null }]]).state)).toBe('home');
  });

  it('reports the current view screen, else home', () => {
    const s = run(fresh(), [
      [T0, scan],
      [T0 + 1, { type: 'view', epoch: 1, source: 'pass', view: welcome }],
    ]).state;
    expect(heartbeatScreen(s)).toBe('welcome');
    expect(heartbeatScreen(run(fresh(), [[T0, { type: 'open', to: 'code' }]]).state)).toBe('home');
  });
});

describe('closed and paused kiosks', () => {
  const closed = { screen: 'closed' } as never;
  const shut = () =>
    run(fresh(), [
      [T0, scan],
      [T0 + 1, { type: 'view', epoch: 1, source: 'pass', view: closed }],
    ]).state;

  it('answers a pass scan while closed, and a later answer clears closed', () => {
    const s = shut();
    expect(s.halt).toBe('closed');
    const again = run(s, [[T0 + 2, scan]]);
    expect(again.effects).toEqual([
      { t: 'scan', epoch: again.state.epoch, code: 'ABC', method: 'camera' },
    ]);
    const open = run(again.state, [
      [T0 + 3, { type: 'view', epoch: again.state.epoch, source: 'pass', view: welcome }],
    ]).state;
    expect(open.halt).toBeNull();
  });

  it('opens the PIN pad and Get help while paused, and keeps the staff menu', () => {
    const paused = run(fresh(), [[T0, { type: 'halt', halt: 'paused' }]]).state;
    expect(
      run(paused, [[T0 + 1, { type: 'open', to: 'lookup', kind: 'email' }]]).state.screen.s,
    ).toBe('home');
    expect(run(paused, [[T0 + 1, { type: 'open', to: 'help' }]]).state.screen.s).toBe('help');
    const pin = run(paused, [[T0 + 1, { type: 'open', to: 'staff' }]]).state;
    expect(pin.screen.s).toBe('staff');
    const menu = run(pin, [
      [T0 + 2, { type: 'staffIn', epoch: pin.epoch, who: { name: 'Sam', role: 'desk' } }],
    ]).state;
    const again = run(menu, [[T0 + 3, { type: 'halt', halt: 'paused' }]]);
    expect(again.state.screen).toMatchObject({ s: 'staff', phase: 'menu' });
    const resumed = run(menu, [[T0 + 3, { type: 'halt', halt: null }]]).state;
    expect(resumed.screen.s).toBe('staff');
    expect(run(menu, [[T0 + 20_002, { type: 'tick' }]]).state.screen.s).toBe('home');
  });
});

describe('unstaffed help', () => {
  it('times out like any other non-home screen', () => {
    const help = run(fresh(), [[T0, { type: 'open', to: 'help' }]]).state;
    const un = run(help, [[T0 + 1, { type: 'helpFailed', epoch: help.epoch }]]).state;
    expect(run(un, [[T0 + 30_100, { type: 'tick' }]]).state.screen.s).toBe('home');
  });
});

describe('staff menu', () => {
  it('locks after 20 s and signs the session out', () => {
    const pin = run(fresh(), [
      [T0, { type: 'open', to: 'staff' }],
      [T0 + 1, { type: 'staffPin', pin: '123456' }],
    ]);
    expect(pin.effects).toEqual([{ t: 'staffSignIn', epoch: pin.state.epoch, pin: '123456' }]);
    const menu = run(pin.state, [
      [T0 + 2, { type: 'staffIn', epoch: pin.state.epoch, who: { name: 'Sam', role: 'desk' } }],
    ]).state;
    expect(run(menu, [[T0 + 19_000, { type: 'tick' }]]).state.screen.s).toBe('staff');
    const out = run(menu, [[T0 + 20_002, { type: 'tick' }]]);
    expect(out.state.screen.s).toBe('home');
    expect(out.effects).toEqual([{ t: 'staffSignOut' }]);
  });
});

describe('misc', () => {
  it('ignores scans when the pass entry is off', () => {
    const s = fresh({ ...CONFIG, entries: { ...CONFIG.entries, pass: false } });
    expect(run(s, [[T0, scan]]).effects).toEqual([]);
  });
});
