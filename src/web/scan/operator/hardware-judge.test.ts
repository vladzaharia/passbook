import { describe, expect, it, vi } from 'vitest';
import { fakeClock } from '../machine/store.test-support.ts';
import { HardwareJudge } from './hardware-judge.ts';

function setup() {
  const clock = fakeClock();
  const signal = vi.fn();
  const judge = new HardwareJudge(clock, signal);
  /** Keys at the given gaps (ms) from now; returns the time of the last. */
  const type = (gaps: number[]) => {
    let t = clock.now();
    gaps.forEach((gap, i) => {
      clock.advance(gap);
      t = clock.now();
      if (i === 0) judge.start(t);
      else judge.extend(t);
    });
    return t;
  };
  return { clock, signal, judge, type };
}

describe('a slow reader (80 to 150 ms apart) is not a keyboard (#588)', () => {
  it.each([
    ['Tab', 150],
    ['Enter', 100],
  ])('a run of letters ended by %s signals nothing', (_name, endGap) => {
    const h = setup();
    const last = h.type([0, 90, 150, 120, 80, 140]);
    h.clock.advance(endGap);
    expect(h.judge.ends(h.clock.now())).toBe(true);
    h.clock.advance(2000);
    expect(h.signal).not.toHaveBeenCalled();
    expect(last).toBeLessThan(h.clock.now());
  });

  it('a run the wedge takes as a scan signals nothing', () => {
    const h = setup();
    h.type([0, 100, 100, 100]);
    h.judge.discard();
    h.clock.advance(2000);
    expect(h.signal).not.toHaveBeenCalled();
  });
});

describe('a person typing still flips the mode', () => {
  it('on the second key when it comes after a pause', () => {
    const h = setup();
    h.type([0]);
    expect(h.signal).not.toHaveBeenCalled();
    h.clock.advance(200);
    expect(h.judge.extend(h.clock.now())).toBe(false);
    expect(h.signal).toHaveBeenCalledTimes(1);
  });

  it('after a lone key, once the run has gone quiet', () => {
    const h = setup();
    h.type([0]);
    h.clock.advance(249);
    expect(h.signal).not.toHaveBeenCalled();
    h.clock.advance(1);
    expect(h.signal).toHaveBeenCalledTimes(1);
  });

  it('a short run followed by Tab is not a reader', () => {
    const h = setup();
    h.type([0, 100]);
    h.clock.advance(100);
    expect(h.judge.ends(h.clock.now())).toBe(false);
    h.clock.advance(500);
    expect(h.signal).toHaveBeenCalledTimes(1);
  });

  it('a long run that stalls before its end is a person', () => {
    const h = setup();
    h.type([0, 100, 100, 100]);
    h.clock.advance(300);
    expect(h.signal).toHaveBeenCalledTimes(1);
  });
});
