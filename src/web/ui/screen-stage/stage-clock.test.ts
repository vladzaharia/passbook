import { describe, expect, it, vi } from 'vitest';
import { createStageClock, watchVisibility } from './stage-clock.ts';

function frames() {
  let queue: ((now: number) => void)[] = [];
  return {
    deps: {
      now: () => 0,
      raf: (fn: (now: number) => void) => queue.push(fn),
      caf: () => {
        queue = [];
      },
    },
    tick: (ts: number) => {
      for (const fn of queue.splice(0)) fn(ts);
    },
    pending: () => queue.length,
  };
}

describe('createStageClock', () => {
  it('dozes: no frames, due timers fire from one real timer, stage time runs in real time', () => {
    let now = 0;
    let wake: (() => void) | null = null;
    const raf = vi.fn(() => 1);
    const fn = vi.fn();
    const clock = createStageClock(
      {
        now: () => now,
        raf,
        caf: () => {},
        setTimer: (f, ms) => {
          wake = f;
          return ms;
        },
        clearTimer: () => {
          wake = null;
        },
      },
      () => false,
      () => {},
    );
    clock.doze();
    clock.after(500, fn);
    expect(raf).not.toHaveBeenCalled();
    now = 500;
    expect(clock.time()).toBe(500);
    (wake as (() => void) | null)?.();
    expect(fn).toHaveBeenCalledOnce();
    clock.after(1000, fn);
    expect(wake).not.toBeNull();
    expect(clock.run()).toBe(true);
    expect(raf).toHaveBeenCalledOnce();
    expect(wake).toBeNull();
  });

  it('runs due timers on stage time, clamping a long gap to 100 ms', () => {
    const f = frames();
    const fn = vi.fn();
    const clock = createStageClock(
      f.deps,
      () => false,
      () => {},
    );
    clock.after(150, fn);
    clock.run();
    f.tick(5000);
    expect(clock.time()).toBe(100);
    expect(fn).not.toHaveBeenCalled();
    f.tick(5060);
    expect(fn).toHaveBeenCalledOnce();
  });

  it('stops asking for frames when a timer halts it, and when onFrame says stop', () => {
    const f = frames();
    const clock = createStageClock(
      f.deps,
      () => false,
      () => {},
    );
    clock.after(0, () => clock.halt());
    clock.run();
    f.tick(16);
    expect(f.pending()).toBe(0);
    let stop = true;
    const other = createStageClock(
      f.deps,
      () => stop,
      () => {},
    );
    other.run();
    f.tick(16);
    expect(f.pending()).toBe(0);
    stop = false;
    other.run();
    expect(f.pending()).toBe(1);
  });
});

describe('watchVisibility', () => {
  it('hides at once, expires after 60 s, and shows again', () => {
    const vis = Object.assign(new EventTarget(), { hidden: false });
    const timers: [() => void, number][] = [];
    const on = { hide: vi.fn(), expire: vi.fn(), show: vi.fn() };
    const stop = watchVisibility(
      vis as never,
      { setTimer: (fn, ms) => timers.push([fn, ms]), clearTimer: () => {} },
      on,
    );
    vis.hidden = true;
    vis.dispatchEvent(new Event('visibilitychange'));
    expect(on.hide).toHaveBeenCalledOnce();
    expect(timers[0]?.[1]).toBe(60_000);
    timers[0]?.[0]();
    expect(on.expire).toHaveBeenCalledOnce();
    vis.hidden = false;
    vis.dispatchEvent(new Event('visibilitychange'));
    expect(on.show).toHaveBeenCalledOnce();
    stop();
  });
});
