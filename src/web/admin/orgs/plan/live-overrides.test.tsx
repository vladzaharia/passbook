import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntitlementItemDto } from '@/shared/contracts/entitlement-admin.ts';
import { useRefetchAtExpiry } from './live-overrides.ts';

const NOW = 1_800_000_000_000;
const item = (expiresAt: number | null): EntitlementItemDto =>
  ({
    key: 'members',
    value: 2,
    presetValue: 1,
    source: 'override',
    note: null,
    expiresAt,
  }) as EntitlementItemDto;

describe('useRefetchAtExpiry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  const setup = (items: EntitlementItemDto[]) => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const view = renderHook(() => useRefetchAtExpiry('o1', items), { wrapper });
    return { spy, view };
  };

  it('refetches once when the next expiry passes', () => {
    const { spy } = setup([item(NOW + 10_000), item(NOW + 99_000)]);
    vi.advanceTimersByTime(9_000);
    expect(spy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);
    expect(spy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(200_000);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('does nothing for an expiry already past', () => {
    const { spy } = setup([item(NOW - 1_000)]);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(spy).not.toHaveBeenCalled();
  });

  it('clears its timer on unmount', () => {
    const { spy, view } = setup([item(NOW + 10_000)]);
    expect(vi.getTimerCount()).toBe(1);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(20_000);
    expect(spy).not.toHaveBeenCalled();
  });
});
