import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backoffSeconds, MAX_AUTO_TRIES, readTries, useRetry, writeTries } from './use-retry.ts';

const base = { mode: 'auto' as const, untilText: '', hasStatusPage: false, random: () => 0 };

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe('backoffSeconds', () => {
  it('doubles from 15 s to a 120 s cap, and jitter only shortens it', () => {
    expect([0, 1, 2, 3, 4, 5].map((n) => backoffSeconds(n, () => 0))).toEqual([
      15, 30, 60, 120, 120, 120,
    ]);
    expect(backoffSeconds(1, () => 0.99)).toBe(23);
  });
});

describe('tries memory', () => {
  it('survives a remount, is per path, and expires', () => {
    writeTries('/a', 3, 1000);
    expect(readTries('/a', 2000)).toBe(3);
    expect(readTries('/b', 2000)).toBe(0);
    expect(readTries('/a', 1000 + 11 * 60_000)).toBe(0);
  });
});

describe('useRetry', () => {
  it('keeps backing off across remounts and stops after the limit', () => {
    const onRetry = vi.fn();
    for (let i = 0; i < MAX_AUTO_TRIES; i++) {
      const { unmount } = renderHook(() => useRetry({ ...base, onRetry, memory: '/p' }));
      act(() => vi.advanceTimersByTime(backoffSeconds(i, () => 0) * 1000));
      unmount();
    }
    expect(onRetry).toHaveBeenCalledTimes(MAX_AUTO_TRIES);
    const last = renderHook(() => useRetry({ ...base, onRetry, memory: '/p' }));
    expect(last.result.current.view.text).toBe('Stopped retrying');
    act(() => vi.advanceTimersByTime(10 * 60_000));
    expect(onRetry).toHaveBeenCalledTimes(MAX_AUTO_TRIES);
    act(() => last.result.current.retryNow());
    expect(onRetry).toHaveBeenCalledTimes(MAX_AUTO_TRIES + 1);
  });

  it('starts the second mount at the next back-off, not 15 s', () => {
    writeTries('/q', 2);
    const { result } = renderHook(() => useRetry({ ...base, onRetry: vi.fn(), memory: '/q' }));
    expect(result.current.view.text).toBe('Retrying in 60 s');
  });
});
