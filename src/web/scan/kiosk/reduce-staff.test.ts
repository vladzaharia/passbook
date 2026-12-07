import { describe, expect, it } from 'vitest';
import { fresh, run, T0 } from './fixtures.test-support.ts';
import type { KioskState } from './types.ts';

const who = { name: 'Sam', role: 'desk' } as const;
/** A pass was scanned and the desk screen is up. */
const refused = (): KioskState => {
  const sent = run(fresh(), [[T0, { type: 'scan', code: 'P1', method: 'camera' }]]).state;
  return run(sent, [
    [
      T0 + 1,
      {
        type: 'view',
        epoch: sent.epoch,
        source: 'pass',
        view: { screen: 'see_desk', overridable: true },
      },
    ],
  ]).state;
};
const menuOf = (s: KioskState) => {
  const pin = run(s, [
    [T0 + 2, { type: 'open', to: 'staff' }],
    [T0 + 3, { type: 'staffPin', pin: '123456' }],
  ]).state;
  return run(pin, [[T0 + 4, { type: 'staffIn', epoch: pin.epoch, who }]]).state;
};

describe('the staff session ends whenever its screen is left', () => {
  it('signs out when a guest answer replaces the menu (admit)', () => {
    const menu = menuOf(refused());
    const out = run(menu, [
      [
        T0 + 4,
        {
          type: 'view',
          epoch: menu.epoch,
          source: 'pass',
          view: { screen: 'welcome', greet: 'M' },
        },
      ],
    ]);
    expect(out.state.screen.s).toBe('view');
    expect(out.effects).toEqual([{ t: 'staffSignOut' }]);
  });

  it('signs out a sign-in that answers after the guest wiped the screen', () => {
    const pin = run(fresh(), [
      [T0 + 1, { type: 'open', to: 'staff' }],
      [T0 + 2, { type: 'staffPin', pin: '123456' }],
    ]).state;
    const wiped = run(pin, [[T0 + 3, { type: 'done' }]]).state;
    const late = run(wiped, [[T0 + 4, { type: 'staffIn', epoch: pin.epoch, who }]]);
    expect(late.state.screen.s).toBe('home');
    expect(late.effects).toEqual([{ t: 'staffSignOut' }]);
  });
});

describe('Admit anyway is for the most recent refusal only', () => {
  it('survives opening the staff pad and the menu', () => {
    expect(menuOf(refused()).lastRefusal).toBe(T0 + 1);
  });

  it.each([
    ['a return to home', { type: 'done' }],
    ['the refused hold running out', { type: 'tick' }],
    ['opening help', { type: 'open', to: 'help' }],
  ] as const)('is kept through %s', (_name, ev) => {
    const at = ev.type === 'tick' ? T0 + 40_000 : T0 + 5;
    expect(run(refused(), [[at, ev]]).state.lastRefusal).toBe(T0 + 1);
  });

  it('is offered after the hold, home and Get help', () => {
    const s = run(refused(), [
      [T0 + 8_001, { type: 'tick' }],
      [T0 + 8_500, { type: 'open', to: 'help' }],
    ]).state;
    expect(menuOf(s).lastRefusal).toBe(T0 + 1);
  });

  it.each([
    ['a new scan', { type: 'scan', code: 'P2', method: 'camera' }],
    ['opening find me', { type: 'open', to: 'lookup', kind: 'email' }],
    ['opening the code pad', { type: 'open', to: 'code' }],
  ] as const)('is cleared by %s', (_name, ev) => {
    expect(run(refused(), [[T0 + 5, ev]]).state.lastRefusal).toBeNull();
  });

  it('is cleared by a pause', () => {
    expect(
      run(refused(), [[T0 + 5, { type: 'halt', halt: 'paused' }]]).state.lastRefusal,
    ).toBeNull();
  });

  it('is replaced by any answer that is not a pass refusal', () => {
    const s = run(refused(), [[T0 + 5, { type: 'open', to: 'code' }]]).state;
    const view = run(s, [
      [
        T0 + 6,
        {
          type: 'view',
          epoch: s.epoch,
          source: 'code',
          view: { screen: 'see_desk', overridable: true },
        },
      ],
    ]).state;
    expect(view.lastRefusal).toBeNull();
  });
});
