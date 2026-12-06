import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DRIFT_MS, driftAt, useBurnIn } from './burn-in.ts';
import { fakeClock } from './fake-clock.ts';

describe('burn-in shift', () => {
  it('stays in place until the first step, then moves one place every interval', () => {
    const clock = fakeClock();
    const { result } = renderHook(() => useBurnIn(true, clock));
    expect(result.current).toEqual(driftAt(0));
    act(() => clock.advance(DRIFT_MS));
    expect(result.current).toEqual(driftAt(1));
    act(() => clock.advance(DRIFT_MS));
    expect(result.current).toEqual(driftAt(2));
  });
  it('is at the centre and has no timer while a verdict shows', () => {
    const clock = fakeClock();
    const { result, rerender } = renderHook(({ on }) => useBurnIn(on, clock), {
      initialProps: { on: true },
    });
    act(() => clock.advance(DRIFT_MS));
    rerender({ on: false });
    expect(result.current).toEqual({ x: 0, y: 0 });
    expect(clock.pending()).toBe(0);
  });
  it('never moves more than the ring', () => {
    for (let n = 0; n < 40; n += 1) {
      const { x, y } = driftAt(n);
      expect(Math.abs(x)).toBeLessThanOrEqual(6);
      expect(Math.abs(y)).toBeLessThanOrEqual(6);
    }
  });
});
