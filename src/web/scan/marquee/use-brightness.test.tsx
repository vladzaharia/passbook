import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { BrightnessSettingsRead } from '../../../shared/contracts/screen-brightness.ts';
import { registerPageShell, resetPageShell } from '../platform/page-shell.ts';
import { setBattery, setThermalState } from '../platform/thermal-state.ts';
import { fakeClock } from './fake-clock.ts';
import { MarqueeScreen, type MarqueeScreenProps } from './marquee-screen.tsx';

const base = { replay: 0, brandName: 'Henry', logoUrl: null, deviceType: 'customer' } as const;
const ZONE = 'America/Chicago';
/** 04:00 in Chicago (UTC-6), 10:00 UTC: inside a 22:00 to 06:00 window there, outside it read in UTC. */
const NIGHT = Date.parse('2026-12-08T10:00:00Z');
const DAY = Date.parse('2026-12-08T18:00:00Z');
/** 01:00 in Tokyo; 08:00 in Los Angeles and 16:00 UTC, both outside the window. */
const TOKYO_NIGHT = Date.parse('2026-12-08T16:00:00Z');
const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
const SLEEP = [{ days: ALL_DAYS, from: '22:00', to: '06:00' }];

afterEach(() => {
  resetPageShell();
  setBattery({});
  setThermalState('nominal');
  document.body.replaceChildren();
});

function setup(props: Partial<MarqueeScreenProps> & { at?: number } = {}) {
  const { at = DAY, ...screenProps } = props;
  const sent: Array<[number | null, number]> = [];
  registerPageShell(
    {
      has: (f) => f === 'brightness',
      brightness: (level, rampMs = 0) => {
        sent.push([level, rampMs]);
        return Promise.resolve({ ok: true });
      },
    },
    () => undefined,
  );
  const clock = fakeClock(at);
  const make = (more: Partial<MarqueeScreenProps> = {}) => (
    <MarqueeScreen {...base} tone="ready" clock={clock} {...screenProps} {...more} />
  );
  const view = render(make());
  return {
    sent,
    clock,
    view,
    last: () => sent[sent.length - 1],
    show: (more: Partial<MarqueeScreenProps>) => view.rerender(make(more)),
  };
}
const settings = (more: BrightnessSettingsRead = {}): BrightnessSettingsRead => more;

describe('Marquee brightness', () => {
  it('rests at ready, then at idle once no scan came for idleAfterMin', () => {
    const t = setup({ brightness: settings({ idleAfterMin: 2 }) });
    expect(t.last()).toEqual([0.8, 600]);
    act(() => t.clock.advance(119_999));
    expect(t.last()).toEqual([0.8, 600]);
    act(() => t.clock.advance(1));
    expect(t.last()).toEqual([0.35, 1200]);
  });

  it('sends a verdict at 1.0, 0 ms, in the same render, and returns to ready after it', () => {
    const t = setup({ brightness: settings({ idleAfterMin: 1 }) });
    act(() => t.clock.advance(60_000));
    expect(t.last()).toEqual([0.35, 1200]);
    const before = t.sent.length;
    t.show({ tone: 'accepted' });
    expect(t.sent.slice(before)).toEqual([[1, 0]]);
    t.show({ tone: 'ready' });
    expect(t.last()).toEqual([0.8, 600]);
  });

  it.each(['rejected', 'attention', 'failed', 'checkedOut', 'undone'] as const)(
    'a %s card is a verdict too',
    (tone) => {
      const t = setup();
      t.show({ tone });
      expect(t.last()).toEqual([1, 0]);
    },
  );

  it('holds ready while staff work, and drops to idle when paused', () => {
    const t = setup({ brightness: settings({ idleAfterMin: 1 }) });
    act(() => t.clock.advance(60_000));
    t.show({ staffOpen: true });
    expect(t.last()).toEqual([0.8, 0]);
    t.show({ staffOpen: false, paused: true });
    expect(t.last()).toEqual([0.35, 1200]);
  });

  it('keeps an offline screen readable', () => {
    const t = setup({ brightness: settings({ idleAfterMin: 1 }) });
    act(() => t.clock.advance(60_000));
    t.show({ tone: 'offline' });
    expect(t.last()).toEqual([0.8, 300]);
  });

  it('sleeps in sleep hours after idleAfter, wakes on a scan, and sleeps again', () => {
    const t = setup({
      brightness: settings({ idleAfterMin: 1, sleep: SLEEP }),
      timeZone: ZONE,
      at: NIGHT,
    });
    expect(screen.queryByTestId('mq-sleep')).toBeNull();
    expect(t.last()).toEqual([0.8, 600]);
    act(() => t.clock.advance(60_000));
    expect(screen.getByTestId('mq-sleep')).toBeTruthy();
    expect(t.last()).toEqual([0.05, 3000]);
    t.show({ tone: 'accepted' });
    expect(screen.queryByTestId('mq-sleep')).toBeNull();
    expect(t.last()).toEqual([1, 0]);
    t.show({ tone: 'ready' });
    expect(t.last()).toEqual([0.8, 600]);
    act(() => t.clock.advance(60_000));
    expect(t.last()).toEqual([0.05, 3000]);
  });

  it('wakes to ready on a tap, and sleeps again after idleAfter', () => {
    const t = setup({
      brightness: settings({ idleAfterMin: 1, sleep: SLEEP }),
      timeZone: ZONE,
      at: NIGHT,
    });
    act(() => t.clock.advance(60_000));
    fireEvent.pointerDown(screen.getByTestId('mq-sleep'));
    expect(screen.queryByTestId('mq-sleep')).toBeNull();
    expect(t.last()).toEqual([0.8, 600]);
    act(() => t.clock.advance(60_000));
    expect(screen.getByTestId('mq-sleep')).toBeTruthy();
  });

  it('reads sleep hours on the org clock across midnight, never UTC', () => {
    const night = setup({
      brightness: settings({ idleAfterMin: 1, sleep: SLEEP }),
      timeZone: ZONE,
      at: NIGHT,
    });
    act(() => night.clock.advance(60_000));
    expect(night.last()).toEqual([0.05, 3000]);
    night.view.unmount();
    const day = setup({
      brightness: settings({ idleAfterMin: 1, sleep: SLEEP }),
      timeZone: ZONE,
      at: DAY,
    });
    act(() => day.clock.advance(60_000));
    expect(day.last()).toEqual([0.35, 1200]);
    day.view.unmount();
    const tokyo = setup({
      brightness: settings({ idleAfterMin: 1, sleep: SLEEP }),
      timeZone: 'Asia/Tokyo',
      at: TOKYO_NIGHT,
    });
    act(() => tokyo.clock.advance(60_000));
    expect(tokyo.last()).toEqual([0.05, 3000]);
  });

  it('mode fixed holds one level for every state, sleep hours still apply', () => {
    const t = setup({
      brightness: settings({ mode: 'fixed', fixed: 50, idleAfterMin: 1, sleep: SLEEP }),
      timeZone: ZONE,
      at: NIGHT,
    });
    expect(t.last()?.[0]).toBe(0.5);
    const before = t.sent.length;
    t.show({ tone: 'accepted' });
    expect(t.sent).toHaveLength(before);
    t.show({ tone: 'ready' });
    act(() => t.clock.advance(60_000));
    expect(t.last()).toEqual([0.05, 3000]);
  });

  it('mode system sends exactly one null and nothing else', () => {
    const t = setup({ brightness: settings({ mode: 'system', idleAfterMin: 1 }) });
    t.show({ tone: 'accepted' });
    t.show({ tone: 'ready' });
    act(() => t.clock.advance(60_000));
    t.show({ paused: true });
    expect(t.sent).toEqual([[null, 0]]);
  });

  it('caps every level, verdicts included, at 0.6 from the power event', () => {
    const t = setup();
    act(() => setBattery({ pct: 10, charging: false }));
    expect(t.last()).toEqual([0.6, 600]);
    const before = t.sent.length;
    t.show({ tone: 'accepted' });
    expect(t.sent).toHaveLength(before);
  });

  it('caps at 0.6 on a hot device', () => {
    const t = setup();
    act(() => setThermalState('slow'));
    expect(t.last()?.[0]).toBe(0.6);
  });

  it('hands the backlight back on unmount', () => {
    const t = setup();
    t.view.unmount();
    expect(t.last()).toEqual([null, 0]);
  });

  it('never dims a scanner', () => {
    const t = setup({ deviceType: 'scanner' });
    t.show({ tone: 'accepted' });
    expect(t.sent).toEqual([]);
  });

  it('a role page uses the overlay only, never the shell', () => {
    const t = setup({ roleOverlay: true, brightness: settings({ idleAfterMin: 1 }) });
    expect(t.sent).toEqual([]);
    const dim = () => document.querySelector<HTMLElement>('[data-screen-dim]');
    expect(dim()?.style.opacity).toBe('0.2');
    t.show({ tone: 'accepted' });
    expect(dim()?.style.opacity).toBe('0');
  });

  it('treats checking and review as active: the ready level at once, from idle', () => {
    const t = setup({ brightness: settings({ idleAfterMin: 1 }) });
    act(() => t.clock.advance(60_000));
    expect(t.last()).toEqual([0.35, 1200]);
    t.show({ tone: 'checking' });
    expect(t.last()).toEqual([0.8, 0]);
    t.show({ tone: 'ready' });
    act(() => t.clock.advance(60_000));
    expect(t.last()).toEqual([0.35, 1200]);
    t.show({ tone: 'review' });
    expect(t.last()).toEqual([0.8, 0]);
  });

  it('ends sleep by itself when the window closes, without a tap or a scan', () => {
    const t = setup({
      brightness: settings({ idleAfterMin: 1, sleep: SLEEP }),
      timeZone: ZONE,
      at: Date.parse('2026-12-08T11:58:30Z'),
    });
    act(() => t.clock.advance(60_000));
    expect(screen.getByTestId('mq-sleep')).toBeTruthy();
    expect(t.last()).toEqual([0.05, 3000]);
    act(() => t.clock.advance(30_000));
    expect(screen.queryByTestId('mq-sleep')).toBeNull();
    expect(t.last()).toEqual([0.35, 1200]);
  });

  it('applies the held level again when the page comes back from the back-forward cache', () => {
    const t = setup();
    expect(t.last()).toEqual([0.8, 600]);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(t.last()).toEqual([null, 0]);
    act(() => {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
    });
    expect(t.last()).toEqual([null, 0]);
    act(() => {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    });
    expect(t.last()).toEqual([0.8, 600]);
  });

  it('mounts the overlay inside the stage, so the staff sheet stays above it', () => {
    setup({ roleOverlay: true, brightness: settings({ idleAfterMin: 1 }) });
    const layer = document.querySelector('[data-screen-dim]');
    expect(layer?.parentElement?.classList.contains('cstage')).toBe(true);
  });
});
