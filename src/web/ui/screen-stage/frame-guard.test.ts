import { afterEach, describe, expect, it, vi } from 'vitest';
import { FRAME_WINDOW } from './budget.ts';
import { createFrameGuard, guardKey, readCap } from './frame-guard.ts';

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
};

/** Feeds `frames` frames `ms` apart from `t`; returns the next timestamp. */
const feed = (g: ReturnType<typeof createFrameGuard>, t: number, frames: number, ms: number) => {
  let ts = t;
  for (let i = 0; i < frames; i++) {
    ts += ms;
    g.sample(ts);
  }
  return ts;
};

afterEach(() => vi.restoreAllMocks());

describe('frame guard', () => {
  it('steps lively to idle after two slow windows, and idle to off after two more', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = memory();
    const onLevel = vi.fn();
    const key = guardKey('b1', 3);
    const g = createFrameGuard({ surface: 'marquee', level: 'lively', key, storage, onLevel });
    let t = feed(g, 0, 1, 0);
    t = feed(g, t, FRAME_WINDOW, 40);
    expect(onLevel).not.toHaveBeenCalled();
    t = feed(g, t, FRAME_WINDOW, 40);
    expect(onLevel).toHaveBeenLastCalledWith('idle');
    expect(readCap(storage, key)).toBe('idle');
    expect(warn).toHaveBeenCalledWith('screen_stage.downgraded', {
      surface: 'marquee',
      p90Bucket: '40',
    });
    t = feed(g, t, FRAME_WINDOW * 2, 50);
    expect(onLevel).toHaveBeenLastCalledWith('off');
    expect(g.level()).toBe('off');
    expect(readCap(storage, guardKey('b2', 3))).toBeNull();
  });

  it('keeps the level when a slow window is followed by a fast one', () => {
    const onLevel = vi.fn();
    const g = createFrameGuard({ surface: 'lobby', level: 'lively', key: 'k', onLevel });
    let t = feed(g, 0, 1, 0);
    t = feed(g, t, FRAME_WINDOW, 40);
    t = feed(g, t, FRAME_WINDOW, 16);
    feed(g, t, FRAME_WINDOW, 40);
    expect(onLevel).not.toHaveBeenCalled();
  });

  it('steps down on three stalls within 60 s, not on three spread wider', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onLevel = vi.fn();
    const g = createFrameGuard({ surface: 'lobby', level: 'idle', key: 'k', onLevel });
    g.sample(0);
    for (const ts of [300, 40_000, 80_000]) g.sample(ts);
    expect(onLevel).not.toHaveBeenCalled();
    g.sample(80_300);
    g.sample(80_600);
    expect(onLevel).toHaveBeenCalledWith('off');
  });

  it('ignores the gap across a reset', () => {
    const onLevel = vi.fn();
    const g = createFrameGuard({ surface: 'lobby', level: 'idle', key: 'k', onLevel });
    for (let i = 0; i < 5; i++) {
      g.sample(i * 1000);
      g.reset();
    }
    expect(onLevel).not.toHaveBeenCalled();
  });

  it('reads only known caps', () => {
    const s = memory();
    s.setItem('k', 'lively');
    expect(readCap(s, 'k')).toBeNull();
    expect(readCap(null, 'k')).toBeNull();
  });
});
