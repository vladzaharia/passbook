// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { liveCodeSvgString } from '@/shared/live-code-mark.ts';
import { createLiveCodeMotion, type LiveCodeMotionEnv } from './live-code-motion.ts';

/** A manual clock: timers fire when `advance` passes their time. */
function clock() {
  let now = 0;
  let id = 0;
  const jobs = new Map<number, { at: number; fn: () => void }>();
  return {
    get now() {
      return now;
    },
    timer: {
      set: (fn: () => void, ms: number) => {
        jobs.set(++id, { at: now + ms, fn });
        return id;
      },
      clear: (h: unknown) => void jobs.delete(h as number),
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...jobs.entries()]
          .filter(([, j]) => j.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        jobs.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
    },
    pending: () => jobs.size,
  };
}

interface Pop {
  m: Element;
  at: number;
  dur: number;
}

function mark(state: Parameters<typeof liveCodeSvgString>[0] = {}, size = 24) {
  document.body.innerHTML = `<span data-lc-run>${liveCodeSvgString({ size, ...state })}</span>`;
  const svg = document.querySelector('svg') as unknown as SVGElement;
  return svg;
}

function setup(env: LiveCodeMotionEnv & { reducedNow?: boolean } = {}, state = {}, size = 24) {
  const c = clock();
  const pops: Pop[] = [];
  const svg = mark(state, size);
  for (const el of svg.querySelectorAll('.lc-m, .lc-core, .lc-seg')) {
    (el as unknown as { animate: unknown }).animate = vi.fn(
      (_k: unknown, o: { duration: number }) => {
        pops.push({ m: el, at: c.now, dur: o.duration });
        return { cancel: vi.fn(), pause: vi.fn(), play: vi.fn() };
      },
    );
  }
  const motion = createLiveCodeMotion({
    seed: 7,
    timer: c.timer,
    reduced: () => env.reducedNow === true,
    watchReduced: () => () => {},
    observe: () => () => {},
    ...env,
  });
  return { c, pops, svg, motion };
}

afterEach(() => vi.unstubAllGlobals());

describe('shimmer', () => {
  it('pops each square on its own clock with 450 ms +-20 % and 0.25 to 1 s gaps', () => {
    const { c, pops, svg, motion } = setup();
    motion.attach(svg);
    c.advance(20000);
    const gaps: number[] = [];
    const byModule = new Map<Element, Pop[]>();
    for (const p of pops) byModule.set(p.m, [...(byModule.get(p.m) ?? []), p]);
    expect(byModule.size).toBe(3);
    for (const list of byModule.values()) {
      expect(list.length).toBeGreaterThan(8);
      for (const p of list) expect(p.dur).toBeGreaterThanOrEqual(360);
      for (const p of list) expect(p.dur).toBeLessThanOrEqual(540);
      for (let i = 1; i < list.length; i++) {
        const prev = list[i - 1] as Pop;
        const gap = (list[i] as Pop).at - prev.at - prev.dur;
        expect(gap).toBeGreaterThanOrEqual(250);
        gaps.push(gap);
      }
    }
    // a square blocked by the half cap draws a fresh gap, so a few run longer
    expect(gaps.filter((g) => g <= 1000).length / gaps.length).toBeGreaterThan(0.6);
    const starts = [...byModule.values()].map((l) => (l[0] as Pop).at);
    expect(new Set(starts).size).toBeGreaterThan(1);
  });

  it('is deterministic for a seed', () => {
    const run = () => {
      const { c, pops, svg, motion } = setup();
      motion.attach(svg);
      c.advance(5000);
      return pops.map((p) => [p.at, p.dur]);
    };
    expect(run()).toEqual(run());
  });

  it('keeps at most half the squares in the out half of a pop', () => {
    const { c, pops, svg, motion } = setup();
    motion.attach(svg);
    c.advance(30000);
    const window = (p: Pop) => [p.at, p.at + p.dur * motion.spec.out] as const;
    for (const p of pops) {
      const [s] = window(p);
      const open = pops.filter((q) => {
        const [a, b] = window(q);
        return a <= s && s < b;
      });
      expect(open.length).toBeLessThanOrEqual(1);
    }
    expect(pops.length).toBeGreaterThan(20);
  });

  it('lets a lone Tick centre pop outward only', () => {
    const { c, svg, motion } = setup({}, {}, 14);
    motion.attach(svg);
    c.advance(3000);
    const core = svg.querySelector('rect.lc-core') as unknown as {
      animate: ReturnType<typeof vi.fn>;
    };
    expect(core.animate).toHaveBeenCalled();
    const frames = core.animate.mock.calls[0]?.[0] as { transform: string }[];
    expect(frames.map((f) => f.transform)).toEqual([
      'scale(1)',
      'scale(1.3)',
      'scale(1)',
      'scale(1)',
    ]);
  });

  it('pops in the beat colours and returns to the resting fill', () => {
    vi.stubGlobal('getComputedStyle', () => ({ fill: 'rgb(6, 9, 18)' }));
    const { c, svg, motion } = setup();
    motion.attach(svg);
    c.advance(3000);
    const m = svg.querySelector('.lc-m') as unknown as { animate: ReturnType<typeof vi.fn> };
    const frames = m.animate.mock.calls[0]?.[0] as { fill: string }[];
    const beat = (svg.getAttribute('data-beat') ?? '').split(',');
    expect(beat.length).toBeGreaterThan(1);
    expect(beat).toContain(frames[1]?.fill);
    expect(frames[0]?.fill).toBe('rgb(6, 9, 18)');
    expect(frames[4]?.fill).toBe(frames[0]?.fill);
  });

  it('falls back to the fill attribute when no computed fill is known', () => {
    vi.stubGlobal('getComputedStyle', () => ({ fill: '' }));
    const { c, svg, motion } = setup();
    motion.attach(svg);
    c.advance(3000);
    const m = svg.querySelector('.lc-m') as unknown as { animate: ReturnType<typeof vi.fn> };
    const frames = m.animate.mock.calls[0]?.[0] as { fill: string }[];
    expect(frames[0]?.fill).toBe(svg.querySelector('.lc-m')?.getAttribute('fill'));
  });

  it('pulls the next pop forward by 0 to 300 ms on a new code', () => {
    const { c, pops, svg, motion } = setup();
    const h = motion.attach(svg);
    c.advance(100);
    h.fresh();
    const before = pops.length;
    c.advance(300);
    expect(pops.length - before).toBeGreaterThanOrEqual(1);
    expect(new Set(pops.slice(before).map((p) => p.m)).size).toBeGreaterThanOrEqual(1);
  });

  it('stops when disposed and schedules nothing', () => {
    const { c, pops, svg, motion } = setup();
    motion.attach(svg).dispose();
    expect(c.pending()).toBe(0);
    c.advance(5000);
    expect(pops).toHaveLength(0);
  });

  it('skips pops while off screen but keeps the clocks cheap', () => {
    let seen: (v: boolean) => void = () => {};
    const { c, pops, svg, motion } = setup({
      observe: (_s, cb) => {
        seen = cb;
        return () => {};
      },
    });
    motion.attach(svg);
    seen(false);
    c.advance(5000);
    expect(pops).toHaveLength(0);
    seen(true);
    c.advance(3000);
    expect(pops.length).toBeGreaterThan(0);
  });

  it('clears the clocks off screen and restarts them on entry', () => {
    let seen: (v: boolean) => void = () => {};
    const { c, svg, motion } = setup({
      observe: (_s, cb) => {
        seen = cb;
        return () => {};
      },
    });
    motion.attach(svg);
    expect(c.pending()).toBeGreaterThan(0);
    seen(false);
    expect(c.pending()).toBe(0);
    seen(true);
    expect(c.pending()).toBeGreaterThan(0);
  });

  it('a new code off screen arms no clock and entering re-arms them', () => {
    let seen: (v: boolean) => void = () => {};
    const { c, svg, motion } = setup({
      observe: (_s, cb) => {
        seen = cb;
        return () => {};
      },
    });
    const h = motion.attach(svg);
    seen(false);
    h.fresh();
    expect(c.pending()).toBe(0);
    seen(true);
    expect(c.pending()).toBeGreaterThan(0);
  });

  it('disposing clears the out-half timers and cancels running pops', () => {
    const { c, pops, svg, motion } = setup();
    const cancels: ReturnType<typeof vi.fn>[] = [];
    for (const el of svg.querySelectorAll('.lc-m')) {
      (el as unknown as { animate: unknown }).animate = vi.fn(() => {
        const cancel = vi.fn();
        cancels.push(cancel);
        return { cancel, pause: vi.fn(), play: vi.fn() };
      });
    }
    const h = motion.attach(svg);
    c.advance(1200);
    expect(pops.length + cancels.length).toBeGreaterThan(0);
    h.dispose();
    expect(c.pending()).toBe(0);
    for (const cancel of cancels) expect(cancel).toHaveBeenCalled();
  });

  it('runs no loop on closed, offline and expired marks', () => {
    for (const state of ['closed', 'offline', 'expired', 'verified'] as const) {
      const { c, pops, svg, motion } = setup({}, { state });
      motion.attach(svg);
      expect(c.pending()).toBe(0);
      c.advance(5000);
      expect(pops).toHaveLength(0);
    }
  });
});

describe('reduced motion', () => {
  it('shows the static pose: no timers, no animation', () => {
    for (const state of ['open', 'reconnecting'] as const) {
      const { c, pops, svg, motion } = setup({ reducedNow: true }, { state });
      motion.attach(svg).fresh();
      expect(c.pending()).toBe(0);
      c.advance(5000);
      expect(pops).toHaveLength(0);
    }
  });
});

describe('new code lap', () => {
  it('runs the lap at 1.35 s for 900 ms through playback rate, then restores it', () => {
    const { c, svg, motion } = setup();
    const lap = {
      animationName: 'lc-lap',
      playbackRate: 1,
      effect: { getComputedTiming: () => ({ duration: 4000 }) },
    };
    (svg.closest('[data-lc-run]') as unknown as { getAnimations: () => unknown[] }).getAnimations =
      () => [lap];
    motion.attach(svg).fresh();
    expect(lap.playbackRate).toBeCloseTo(4000 / 1350, 5);
    c.advance(899);
    expect(lap.playbackRate).toBeGreaterThan(1);
    c.advance(2);
    expect(lap.playbackRate).toBe(1);
  });
});

describe('reconnecting', () => {
  it('drifts four dashes round, lengths between 4 and 18 % with gaps of at least 9 %', () => {
    const { svg, motion, c } = setup({}, { state: 'reconnecting' });
    const calls: { frames: Record<string, unknown>[]; opts: Record<string, unknown> }[] = [];
    for (const p of svg.querySelectorAll('.lc-seg')) {
      (p as unknown as { animate: unknown }).animate = vi.fn((frames, opts) => {
        calls.push({ frames, opts });
        return { cancel: vi.fn(), pause: vi.fn(), play: vi.fn() };
      });
    }
    motion.attach(svg);
    c.advance(10);
    const laps = calls.filter((x) => x.opts.duration === motion.spec.rc.lap);
    expect(laps).toHaveLength(4);
    for (const l of laps) expect(l.opts.iterations).toBe(Infinity);
    const dashes = calls.filter((x) => x.frames[0] && 'strokeDasharray' in x.frames[0]);
    expect(dashes).toHaveLength(4);
    const len = (call: (typeof calls)[number], i: number) =>
      parseFloat(String(call.frames[i]?.strokeDasharray));
    const steps = (dashes[0] as (typeof calls)[number]).frames.length;
    expect(steps).toBe(motion.spec.rc.steps + 1);
    for (let i = 0; i < steps; i++) {
      const row = dashes.map((d) => len(d, i));
      for (const L of row) {
        expect(L).toBeGreaterThanOrEqual(4);
        expect(L).toBeLessThanOrEqual(18);
      }
      for (let j = 0; j < 4; j++) {
        const gap = 25 - ((row[j] as number) + (row[(j + 1) % 4] as number)) / 2;
        expect(gap).toBeGreaterThanOrEqual(9 - 1e-9);
      }
    }
    expect(dashes.map((d) => len(d, 0))).toEqual([12, 6, 16, 9]);
    expect(dashes.map((d) => len(d, steps - 1))).toEqual([12, 6, 16, 9]);
  });

  it('rests on the static form 12/6/16/9 in the kit', () => {
    const svg = mark({ state: 'reconnecting' });
    const lens = [...svg.querySelectorAll('.lc-seg')].map((p) =>
      parseFloat(p.getAttribute('stroke-dasharray') ?? ''),
    );
    expect(lens).toEqual([12, 6, 16, 9]);
    expect(svg.getAttribute('class')).toContain('lc-rc');
  });

  it('always keeps gaps open across many seeds', () => {
    const { motion } = setup();
    for (let s = 1; s < 60; s++) {
      for (const row of motion.lengths(s)) {
        for (let j = 0; j < 4; j++) {
          expect(
            25 - ((row[j] as number) + (row[(j + 1) % 4] as number)) / 2,
          ).toBeGreaterThanOrEqual(9 - 1e-9);
          expect(row[j]).toBeGreaterThanOrEqual(4);
          expect(row[j]).toBeLessThanOrEqual(18);
        }
      }
    }
  });
});

describe('self-contained', () => {
  it('names nothing outside itself, so the door can embed its source', () => {
    const src = createLiveCodeMotion.toString();
    expect(src).not.toMatch(/\b(import|require|cov_)\b|__name|__vite|_jsx/);
  });
});
