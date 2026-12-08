import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KIOSK_CASES, PANEL_CASES } from '../../visual-kiosk.tsx';
import { FAKE_STAGE } from '../../visual-kiosk-scenes.tsx';
import type { KioskState } from '../types.ts';
import { KioskStage } from './kiosk-stage.tsx';

const brand = { name: 'Rain City Fit', logoUrl: null };
const ctl = { dispatch: vi.fn(), read: vi.fn() };
const mk = (state: KioskState, scenes?: 'off' | 'idle' | 'lively') =>
  render(
    <KioskStage
      state={state}
      controller={ctl}
      brand={brand}
      scenes={scenes}
      sceneImporters={FAKE_STAGE}
    />,
  );

beforeEach(() => {
  vi.stubGlobal('requestIdleCallback', (fn: () => void) => {
    fn();
    return 1;
  });
  vi.stubGlobal('navigator', { ...navigator, hardwareConcurrency: 8, onLine: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Lobby scenes', () => {
  it('default off: no slot, no live mark, the CSS Buddy stays on the help card', () => {
    const { container } = mk((PANEL_CASES['help-coming'] as () => KioskState)());
    expect(container.querySelector('[data-screen-stage]')).toBeNull();
    expect(container.querySelector('[data-scenes-live]')).toBeNull();
    expect(container.querySelector('.kview-buddy-seat')).toBeNull();
    expect(container.querySelector('.kview-buddy')).not.toBeNull();
  });

  it('on: the slot sits before the body inside the drift element, and the verdict is in the first commit', () => {
    const { container, getByTestId } = mk((KIOSK_CASES.welcome as () => KioskState)(), 'idle');
    const shift = container.querySelector('.kiosk-shift');
    expect(shift?.firstElementChild?.getAttribute('data-screen-stage')).toBe('lobby');
    expect(getByTestId('kiosk-result')).toBeTruthy();
  });

  it('help card: the scene Buddy replaces the CSS one once the stage is live', async () => {
    const view = mk((KIOSK_CASES.attract as () => KioskState)(), 'lively');
    const { container } = view;
    // idle callback, two chunks, then the mount
    await waitFor(() => {
      expect(container.querySelector('[data-scenes-live]')).not.toBeNull();
    });
    view.rerender(
      <KioskStage
        state={(PANEL_CASES['help-coming'] as () => KioskState)()}
        controller={ctl}
        brand={brand}
        scenes="lively"
        sceneImporters={FAKE_STAGE}
      />,
    );
    expect(container.querySelector('.kview-buddy')).toBeNull();
    expect(container.querySelector('[data-keep="words"]')).not.toBeNull();
    expect(container.querySelector('[data-keep="actions"]')).not.toBeNull();
  });
});
