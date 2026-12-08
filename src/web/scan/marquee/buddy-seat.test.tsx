import { readFileSync } from 'node:fs';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BEAT_MS, BUSY_DOOR_MS, beatDue, buddyVisible, resetBusyDoor } from './buddy-seat.tsx';
import type { PresetId } from './content.ts';
import { fakeClock } from './fake-clock.ts';
import { ATTRACT_MS } from './idle.ts';
import { MarqueeScreen } from './marquee-screen.tsx';

const base = { replay: 0, brandName: 'Henry', logoUrl: null };
const css = readFileSync('src/web/scan/marquee/buddy-seat.css', 'utf8');
const ALL: Array<PresetId | undefined> = [
  undefined,
  'split',
  'greeting',
  undefined,
  undefined,
  'line',
  'strip',
  'desk',
];

beforeEach(() => resetBusyDoor());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('seat placement', () => {
  it.each(['split', 'greeting', 'desk', undefined] as const)(
    '%s: the seat is on the layer and the lane is reserved',
    (preset) => {
      const { container } = render(
        <MarqueeScreen {...base} tone="ready" preset={preset} clock={fakeClock()} />,
      );
      const layer = container.querySelector('.layer');
      expect(layer?.hasAttribute('data-seat')).toBe(true);
      expect(screen.getByTestId('mq-seat').className).toBe('bd-seat');
      expect(screen.getByTestId('mq-seat').getAttribute('data-side')).toBe('r');
      expect(layer?.querySelector('.cstage-buddy-art')).not.toBeNull();
    },
  );
  it('line and strip carry no seat until the setting turns it on', () => {
    for (const preset of ['line', 'strip'] as const) {
      const off = render(
        <MarqueeScreen {...base} tone="ready" preset={preset} clock={fakeClock()} />,
      );
      expect(off.container.querySelector('[data-seat]')).toBeNull();
      off.unmount();
      const on = render(
        <MarqueeScreen {...base} tone="ready" preset={preset} buddy clock={fakeClock()} />,
      );
      expect(on.container.querySelector('[data-seat]')).not.toBeNull();
      on.unmount();
    }
  });
  it('mirrors to the left when the reader is on the left', () => {
    render(<MarqueeScreen {...base} tone="ready" edge="left" clock={fakeClock()} />);
    expect(screen.getByTestId('mq-seat').getAttribute('data-side')).toBe('l');
  });
  it('sizes the seat 130 to 250 px and reserves seat width plus a gap as the lane', () => {
    expect(css).toMatch(/--bd-h:\s*clamp\(130px,[^;]*250px\)/);
    expect(css).toMatch(/--bd-lane:\s*calc\(var\(--bd-w\) \+ var\(--s4\)\)/);
    expect(css).not.toMatch(/stroke/);
  });
  it('is one function that decides visibility, with the look default when absent', () => {
    expect(ALL.map((preset) => buddyVisible({ preset }))).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      true,
    ]);
    expect(buddyVisible({ preset: 'line', buddy: true })).toBe(true);
    expect(buddyVisible({ preset: 'desk', buddy: false })).toBe(false);
  });
});

describe('busy door', () => {
  it('plays a beat after a quiet door and not within 4 s of the last scan', () => {
    expect(BEAT_MS).toBeLessThanOrEqual(480);
    expect(beatDue(null, 1000, false)).toBe(true);
    expect(beatDue(1000, 1000 + BUSY_DOOR_MS - 1, false)).toBe(false);
    expect(beatDue(1000, 1000 + BUSY_DOOR_MS, false)).toBe(true);
  });
  it('beats on the first verdict, not on the next one 2 s later, then again after 4 s', () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    const verdict = (n: number) => (
      <MarqueeScreen {...base} tone="accepted" replay={n} clock={fakeClock()} />
    );
    const first = render(verdict(1));
    expect(screen.getByTestId('mq-seat').hasAttribute('data-beat')).toBe(true);
    act(() => {
      vi.advanceTimersByTime(BEAT_MS);
    });
    expect(screen.getByTestId('mq-seat').hasAttribute('data-beat')).toBe(false);
    first.unmount();
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    const second = render(verdict(2));
    expect(screen.getByTestId('mq-seat').hasAttribute('data-beat')).toBe(false);
    second.unmount();
    act(() => {
      vi.advanceTimersByTime(BUSY_DOOR_MS);
    });
    render(verdict(3));
    expect(screen.getByTestId('mq-seat').hasAttribute('data-beat')).toBe(true);
  });
  it('plays no beat under reduced motion', () => {
    expect(beatDue(null, 0, true)).toBe(false);
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('reduce'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    render(<MarqueeScreen {...base} tone="accepted" replay={1} clock={fakeClock()} />);
    expect(screen.getByTestId('mq-seat').hasAttribute('data-beat')).toBe(false);
    expect(css).toMatch(/prefers-reduced-motion:\s*no-preference\)\s*\{\s*\.bd-seat\[data-beat\]/);
  });
});

describe('who gets a Buddy', () => {
  it('white-label hides it and reserves no lane', () => {
    const { container } = render(
      <MarqueeScreen {...base} tone="ready" whiteLabel clock={fakeClock()} />,
    );
    expect(screen.queryByTestId('mq-seat')).toBeNull();
    expect(container.querySelector('[data-seat]')).toBeNull();
  });
  it('Duo: inside has none, outside has it', () => {
    const inside = render(
      <MarqueeScreen {...base} tone="ready" duo="inside" clock={fakeClock()} />,
    );
    expect(screen.queryByTestId('mq-seat')).toBeNull();
    inside.unmount();
    render(<MarqueeScreen {...base} tone="ready" duo="outside" clock={fakeClock()} />);
    expect(screen.getByTestId('mq-seat')).not.toBeNull();
  });
});

describe('idle sleep', () => {
  const zs = () => document.querySelector('[data-testid=mq-seat] [data-k="zz"]');
  it('seats the sleep pose on idle once asleep and the awake pose before', () => {
    const props = { ...base, clock: fakeClock() };
    const { rerender } = render(<MarqueeScreen {...props} tone="ready" />);
    expect(zs()).toBeNull();
    act(() => props.clock.advance(ATTRACT_MS));
    expect(zs()).not.toBeNull();
    rerender(<MarqueeScreen {...props} tone="accepted" replay={1} />);
    expect(zs()).toBeNull();
  });
});

describe('idle glance', () => {
  const seat = () => screen.getAllByTestId('mq-seat').at(-1) as HTMLElement;
  it('marks the seat on awake idle only, never on a verdict or asleep', () => {
    const props = { ...base, clock: fakeClock() };
    const { rerender } = render(<MarqueeScreen {...props} tone="ready" />);
    expect(seat().hasAttribute('data-glance')).toBe(true);
    rerender(<MarqueeScreen {...props} tone="accepted" replay={1} />);
    expect(seat().hasAttribute('data-glance')).toBe(false);
    rerender(<MarqueeScreen {...props} tone="rejected" />);
    expect(seat().hasAttribute('data-glance')).toBe(false);
    rerender(<MarqueeScreen {...props} tone="ready" />);
    act(() => props.clock.advance(ATTRACT_MS));
    expect(seat().hasAttribute('data-glance')).toBe(false);
  });
  it('is CSS only: 12 s, transform and opacity, inside no-preference', () => {
    expect(css).toMatch(
      /prefers-reduced-motion:\s*no-preference\)\s*\{[\s\S]*\.bd-seat\[data-glance\] > \.cstage-buddy-art \{\s*animation: bd-glance 12s/,
    );
    const frames = /@keyframes bd-glance \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    const props = [...frames.matchAll(/([a-z-]+):/g)].map((m) => m[1]);
    expect(new Set(props.filter((p) => p !== undefined))).toEqual(
      new Set(['transform', 'opacity']),
    );
  });
  it('plays nothing under reduced motion', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('reduce'),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const outside = css.replace(
      /@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}\n/,
      '',
    );
    expect(outside).not.toMatch(/animation:\s*bd-glance/);
  });
});

describe('defects', () => {
  const read = (f: string) => readFileSync(`src/web/scan/marquee/${f}`, 'utf8');
  it('(a) the idle Validator keeps Buddy out of the words: the seat is out of flow', () => {
    expect(css).toMatch(/\.bd-seat \{[^}]*position: absolute/);
    expect(css).toMatch(/\.cstage \.layer\[data-seat\] > \.cstage-copy \{\s*padding-bottom/);
  });
  it('(b) the Strip cue stays inside the page margin', () => {
    expect(read('./idle.css')).toMatch(
      /\.layer\[data-preset="strip"\] \.mq-slot-cue \.cue\[data-edge\] \{[^}]*max-width: 100%/,
    );
  });
  it('(c) the Greeting review fills the stage and carries the seat', () => {
    const { container } = render(
      <MarqueeScreen
        {...base}
        tone="review"
        preset="greeting"
        draft={{ label: 'To pay', value: '$12.00' }}
        clock={fakeClock()}
      />,
    );
    expect(container.querySelector('[data-seat]')).not.toBeNull();
    expect(screen.getByTestId('mq-seat')).not.toBeNull();
  });
});
