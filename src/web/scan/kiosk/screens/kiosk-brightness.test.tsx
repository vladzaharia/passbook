import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerPageShell } from '../../platform/page-shell.ts';
import { CONFIG, fresh } from '../fixtures.test-support.ts';
import { KioskStage } from './kiosk-stage.tsx';

const brand = { name: 'Rain City Fit', logoUrl: null };
const stage = (config = CONFIG) => (
  <KioskStage
    state={fresh(config)}
    controller={{ dispatch: vi.fn(), read: vi.fn() }}
    brand={brand}
  />
);
const opacity = (): number => {
  const layer = document.querySelector<HTMLElement>('[data-screen-dim]');
  return layer ? Number(layer.style.opacity) : 0;
};

afterEach(cleanup);

describe('kiosk brightness', () => {
  it('dims the page at ready level, and not at all in system mode', () => {
    const on = render(stage());
    expect(opacity()).toBeCloseTo(0.2);
    on.unmount();
    expect(document.querySelector('[data-screen-dim]')).toBeNull();
    render(stage({ ...CONFIG, brightness: { mode: 'system' } } as never));
    expect(opacity()).toBe(0);
  });

  it('lifts the dim on a tap that stays on home, and dims again after the dwell', () => {
    vi.useFakeTimers();
    try {
      render(stage());
      act(() => void vi.advanceTimersByTime(35 * 60_000));
      expect(opacity()).toBeCloseTo(0.65);
      act(() => void fireEvent.pointerDown(document.body));
      expect(opacity()).toBeCloseTo(0.2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('draws the overlay when no shell is connected', () => {
    render(stage());
    expect(document.querySelector('[data-screen-dim]')).not.toBeNull();
  });

  it('sends the native op, and no overlay, when the page shell lists brightness', () => {
    const brightness = vi.fn(() => Promise.resolve({ ok: true as const }));
    const off = registerPageShell(
      { has: (f: string) => f === 'brightness', brightness } as never,
      () => {},
    );
    try {
      render(stage());
      expect(brightness).toHaveBeenCalledWith(expect.closeTo(0.8), expect.any(Number));
      expect(document.querySelector('[data-screen-dim]')).toBeNull();
    } finally {
      off();
    }
  });
});
