import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KIOSK_CASES } from '../../visual-kiosk.tsx';
import { SCREEN_INFO } from '../fixtures.test-support.ts';
import type { KioskState } from '../types.ts';
import { KioskStage } from './kiosk-stage.tsx';

const brand = { name: 'Rain City Fit', logoUrl: null };
const flag = (state: KioskState, liveCodeMark: boolean): KioskState =>
  ({
    ...state,
    config: state.config && { ...state.config, screen: { ...SCREEN_INFO, liveCodeMark } },
  }) as KioskState;
function show(state: KioskState) {
  const controller = { dispatch: vi.fn(), read: vi.fn() };
  return render(<KioskStage state={state} controller={controller} brand={brand} />);
}
const make = (name: string) => KIOSK_CASES[name]?.() as KioskState;
const idle = 'kiosk-livecode-idle';
const seal = 'kiosk-livecode-seal';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Lobby LiveCode mark', () => {
  it('attract: plain mark with the flag, nothing without it', () => {
    const on = show(flag(make('attract'), true));
    expect(on.queryByTestId(idle)?.querySelector('svg')).not.toBeNull();
    on.unmount();
    expect(show(flag(make('attract'), false)).queryByTestId(idle)).toBeNull();
  });

  it('ok result: sealed mark with the flag, nothing without it', () => {
    const on = show(flag(make('welcome'), true));
    const el = on.getByTestId(seal);
    expect(el.querySelector('svg')?.getAttribute('class')).toContain('lc-sealed');
    expect(Number(el.querySelector('svg')?.getAttribute('width'))).toBeGreaterThanOrEqual(48);
    expect(on.getByTestId('kiosk-done')).not.toBeNull();
    on.unmount();
    expect(show(flag(make('welcome'), false)).queryByTestId(seal)).toBeNull();
  });

  it('never on a refusal, hold or offline result', () => {
    for (const name of ['see-desk', 'locked', 'closed', 'paused', 'offline', 'offline-desk']) {
      const v = show(flag(make(name), true));
      expect(v.queryByTestId(seal), name).toBeNull();
      v.unmount();
    }
    const base = flag(make('welcome'), true);
    const off = show({ ...base, net: { online: false, since: base.now } });
    expect(off.queryByTestId(seal)).toBeNull();
  });

  it('reduced motion: the word is still, with no slide', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('prefers-reduced-motion: reduce'),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    expect(
      show(flag(make('welcome'), true))
        .getByTestId(seal)
        .hasAttribute('data-still'),
    ).toBe(true);
  });

  it('full motion: the word slides after 220 ms', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: false,
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    expect(
      show(flag(make('welcome'), true))
        .getByTestId(seal)
        .hasAttribute('data-still'),
    ).toBe(false);
  });
});
