import { readFileSync } from 'node:fs';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aimOf, BUSY_DOOR_MS, beatDue, buddyVisible, POSE_OF } from './buddy-seat.tsx';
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
  it.each(['line', 'strip'] as const)(
    '%s: the opt-in seat mounts in the band, not the corner',
    (preset) => {
      const off = render(
        <MarqueeScreen {...base} tone="ready" preset={preset} clock={fakeClock()} />,
      );
      expect(screen.queryByTestId('mq-seat')).toBeNull();
      off.unmount();
      const { container } = render(
        <MarqueeScreen {...base} tone="ready" preset={preset} buddy clock={fakeClock()} />,
      );
      const layer = container.querySelector('.layer');
      expect(layer?.hasAttribute('data-seat-band')).toBe(true);
      expect(layer?.hasAttribute('data-seat')).toBe(false);
      expect(screen.getAllByTestId('mq-seat')).toHaveLength(1);
      expect(screen.getByTestId('mq-seat').hasAttribute('data-band')).toBe(true);
      expect(layer?.contains(screen.getByTestId('mq-seat'))).toBe(true);
    },
  );
  it('mirrors to the left when the reader is on the left', () => {
    render(<MarqueeScreen {...base} tone="ready" edge="left" clock={fakeClock()} />);
    expect(screen.getByTestId('mq-seat').getAttribute('data-side')).toBe('l');
  });
  it('sizes the seat 130 to 250 px and reserves seat width plus a gap as the lane', () => {
    expect(css).toMatch(/--bd-h:\s*clamp\(130px,[^;]*250px\)/);
    expect(css).toMatch(/--bd-lane:\s*calc\(var\(--bd-w\) \+ var\(--s4\) \+ var\(--s1\)\)/);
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

const lastBuddy = () => screen.getAllByTestId('mq-seat').at(-1)?.querySelector('[data-buddy]');

describe('busy door', () => {
  it('plays a beat after a quiet door and not within 4 s of the last scan', () => {
    expect(beatDue(null, 1000, false)).toBe(true);
    expect(beatDue(1000, 1000 + BUSY_DOOR_MS - 1, false)).toBe(false);
    expect(beatDue(1000, 1000 + BUSY_DOOR_MS, false)).toBe(true);
  });
  it('beats on the first verdict, not on the next one 2 s later, then again after 4 s', () => {
    const clock = fakeClock();
    const beat = () => lastBuddy()?.getAttribute('data-beat') ?? null;
    const { rerender } = render(
      <MarqueeScreen {...base} tone="accepted" replay={1} clock={clock} />,
    );
    expect(beat()).toBe('hop');
    act(() => clock.advance(1500));
    rerender(<MarqueeScreen {...base} tone="accepted" replay={2} clock={clock} />);
    expect(beat()).toBeNull();
    act(() => clock.advance(BUSY_DOOR_MS));
    rerender(<MarqueeScreen {...base} tone="accepted" replay={3} clock={clock} />);
    expect(beat()).toBe('hop');
  });
  it('keeps the beat when the same scan remounts the layer a tick later', () => {
    const clock = fakeClock();
    const { rerender } = render(
      <MarqueeScreen {...base} tone="accepted" replay={1} clock={clock} />,
    );
    act(() => clock.advance(10));
    rerender(<MarqueeScreen {...base} tone="accepted" replay={2} clock={clock} />);
    expect(lastBuddy()?.getAttribute('data-beat')).toBe('hop');
  });

  it("keeps each screen's door apart", () => {
    const a = fakeClock();
    const first = render(<MarqueeScreen {...base} tone="accepted" replay={1} clock={a} />);
    first.unmount();
    render(<MarqueeScreen {...base} tone="accepted" replay={1} clock={fakeClock()} />);
    expect(lastBuddy()?.getAttribute('data-beat')).toBe('hop');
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
    expect(lastBuddy()?.getAttribute('data-beat')).toBeNull();
    expect(css).not.toMatch(/bd-hop/);
  });
  it('no state hides the violet pass: the kit hides it for a card prop', () => {
    for (const p of Object.values(POSE_OF)) expect(p).not.toHaveProperty('card');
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

describe('state map poses', () => {
  const pose = () => screen.getAllByTestId('mq-seat').at(-1)?.querySelector('[data-pose]');
  it.each(['top', 'bottom', 'left', 'right'] as const)(
    'idle aims toward the %s reader edge',
    (edge) => {
      render(<MarqueeScreen {...base} tone="ready" edge={edge} clock={fakeClock()} />);
      expect(pose()?.getAttribute('data-pose')).toBe('aim');
      expect(pose()?.getAttribute('data-aim')).toBe(edge);
    },
  );
  it('aims top with no reader edge set or none', () => {
    expect(aimOf(undefined)).toBe('top');
    expect(aimOf('none')).toBe('top');
  });
  it('hold uses the hold pose and offline the unplugged pose', () => {
    const { rerender } = render(<MarqueeScreen {...base} tone="review" hold clock={fakeClock()} />);
    expect(pose()?.getAttribute('data-pose')).toBe('hold');
    rerender(<MarqueeScreen {...base} tone="offline" clock={fakeClock()} />);
    expect(pose()?.getAttribute('data-pose')).toBe('unplugged');
  });
  it('sleep Zs drift up-left when Buddy sits on the left edge', () => {
    const props = { ...base, clock: fakeClock() };
    render(<MarqueeScreen {...props} tone="ready" edge="left" />);
    act(() => props.clock.advance(ATTRACT_MS));
    const zz = screen.getAllByTestId('mq-seat').at(-1)?.querySelector('[data-k="zz"]');
    expect(zz?.getAttribute('data-side')).toBe('l');
  });
  it('Frame seats the feet on the sheet edge, not the page padding', () => {
    expect(css).toMatch(/\[data-preset="frame"\] \.bd-seat \{\s*bottom: calc\(var\(--fw\) \* 2\)/);
  });
});

describe('state beats', () => {
  const art = () => lastBuddy()?.querySelector('[data-mood]');
  const cases = [
    ['reading', 'checking', 'lock', 'flat', null],
    ['ok', 'accepted', 'rest', 'happy', 'hop'],
    ['checked out', 'checkedOut', 'rest', 'happy', 'bye'],
    ['refused', 'rejected', 'sorry', 'flat', 'dip'],
    ['see staff', 'attention', 'sorry', 'flat', 'dip'],
    ['offline', 'offline', 'unplugged', 'flat', 'droop'],
  ] as const;
  it.each(cases)('%s: pose, mood and beat paint on frame 0', (_n, tone, pose, mood, beat) => {
    render(<MarqueeScreen {...base} tone={tone} replay={1} clock={fakeClock()} />);
    expect(lastBuddy()?.getAttribute('data-pose')).toBe(pose);
    expect(lastBuddy()?.getAttribute('data-scene')).toBe('scan');
    expect(lastBuddy()?.hasAttribute('data-replay')).toBe(false);
    expect(art()?.getAttribute('data-mood')).toBe(mood);
    expect(lastBuddy()?.getAttribute('data-beat')).toBe(beat);
  });
  it('partial tilts and hold nods', () => {
    const partial = render(
      <MarqueeScreen {...base} tone="accepted" partial replay={1} clock={fakeClock()} />,
    );
    expect(lastBuddy()?.getAttribute('data-beat')).toBe('tilt');
    partial.unmount();
    render(<MarqueeScreen {...base} tone="review" hold replay={1} clock={fakeClock()} />);
    expect(lastBuddy()?.getAttribute('data-pose')).toBe('hold');
    expect(lastBuddy()?.getAttribute('data-beat')).toBe('nod');
  });
  it('no state is sad', () => {
    for (const p of Object.values(POSE_OF)) expect(p.mood).not.toBe('sad');
    expect(css).not.toMatch(/bd-hop/);
  });
  it('the seat renders once, in the live layer only', () => {
    const clock = fakeClock();
    const { rerender } = render(
      <MarqueeScreen {...base} tone="accepted" replay={1} clock={clock} />,
    );
    rerender(<MarqueeScreen {...base} tone="rejected" replay={2} clock={clock} />);
    expect(screen.getAllByTestId('mq-seat')).toHaveLength(1);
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
