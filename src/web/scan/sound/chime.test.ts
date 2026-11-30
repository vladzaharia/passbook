import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRingCadence, type RingMode } from './chime.ts';

describe('ring cadence', () => {
  let rings: number;
  let buzz: number;
  let mode: RingMode;
  const make = () =>
    createRingCadence(
      {
        chime: () => {
          rings += 1;
        },
        vibrate: () => {
          buzz += 1;
        },
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      },
      () => mode,
    );
  beforeEach(() => {
    vi.useFakeTimers();
    rings = 0;
    buzz = 0;
    mode = 'ring';
  });
  afterEach(() => vi.useRealTimers());

  it('rings at 0, 45 and 90 s, then goes quiet', () => {
    make().start('a');
    expect(rings).toBe(1);
    vi.advanceTimersByTime(44_999);
    expect(rings).toBe(1);
    vi.advanceTimersByTime(1);
    expect(rings).toBe(2);
    vi.advanceTimersByTime(45_000);
    expect(rings).toBe(3);
    vi.advanceTimersByTime(10 * 60_000);
    expect(rings).toBe(3);
    expect(buzz).toBe(3);
  });

  it('stops when another device claims it', () => {
    const c = make();
    c.start('a');
    vi.advanceTimersByTime(10_000);
    c.stop('a');
    vi.advanceTimersByTime(120_000);
    expect(rings).toBe(1);
  });

  it('counts from the raise: a late doorbell rings only what is left', () => {
    make().start('a', 50_000);
    expect(rings).toBe(1);
    vi.advanceTimersByTime(39_999);
    expect(rings).toBe(1);
    vi.advanceTimersByTime(1);
    expect(rings).toBe(2);
    vi.advanceTimersByTime(120_000);
    expect(rings).toBe(2);
  });

  it('is silent for Badge and Off, and keeps each request apart', () => {
    mode = 'badge';
    const c = make();
    c.start('a');
    vi.advanceTimersByTime(120_000);
    expect(rings).toBe(0);
    mode = 'ring';
    c.start('b');
    c.start('c');
    c.stop('b');
    vi.advanceTimersByTime(45_000);
    expect(rings).toBe(3);
    c.stopAll();
    vi.advanceTimersByTime(120_000);
    expect(rings).toBe(3);
  });
});
