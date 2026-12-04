import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePractice } from './use-practice.ts';

function deps() {
  const sync = { send: vi.fn(async () => undefined), flush: vi.fn(async () => undefined) };
  return {
    sync: sync as unknown as Parameters<typeof usePractice>[0]['sync'],
    flush: sync.flush,
    now: () => 1_000,
    mode: 'test' as const,
    inKit: () => true,
  };
}

afterEach(() => vi.useRealTimers());

describe('usePractice', () => {
  it('flushes queued progress on mount and when the device comes back online', () => {
    const d = deps();
    const { unmount } = renderHook(() => usePractice(d));
    expect(d.flush).toHaveBeenCalledTimes(1);
    act(() => void window.dispatchEvent(new Event('online')));
    expect(d.flush).toHaveBeenCalledTimes(2);
    unmount();
    window.dispatchEvent(new Event('online'));
    expect(d.flush).toHaveBeenCalledTimes(2);
  });

  it('keeps one store across renders and ticks it every 5 s', () => {
    vi.useFakeTimers();
    const d = deps();
    const { result, rerender } = renderHook(() => usePractice(d));
    const store = result.current.store;
    const dispatch = vi.spyOn(store, 'dispatch');
    rerender();
    expect(result.current.store).toBe(store);
    act(() => void vi.advanceTimersByTime(5_000));
    expect(dispatch).toHaveBeenCalledWith({ type: 'tick', now: 1_000 });
  });

  it('reports practice unavailable on a Live session', () => {
    const d = { ...deps(), mode: 'live' as const };
    const { result } = renderHook(() => usePractice(d));
    expect(result.current.snapshot.available).toBe(false);
  });
});
