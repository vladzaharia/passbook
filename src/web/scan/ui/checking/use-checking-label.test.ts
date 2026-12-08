import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCAN_CHECKING_COPY } from '../../../../shared/copy/scan-checking.ts';
import { useCheckingLabel } from './use-checking-label.ts';

describe('useCheckingLabel', () => {
  let t = 0;
  const now = () => t;
  const advance = (ms: number) =>
    act(() => {
      t += ms;
      vi.advanceTimersByTime(ms);
    });

  beforeEach(() => {
    t = 1000;
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('follows the phase: hidden, checking, long, offline', () => {
    const { result } = renderHook(() => useCheckingLabel(1000, false, 'customer', 300, now));
    expect(result.current).toMatchObject({ phase: 'quiet', labelShown: false });
    advance(150);
    expect(result.current).toMatchObject({ phase: 'checking', labelShown: false });
    advance(150);
    expect(result.current).toMatchObject({
      phase: 'checking',
      labelShown: true,
      label: SCAN_CHECKING_COPY.checking,
    });
    advance(1200);
    expect(result.current).toMatchObject({
      phase: 'long',
      labelShown: true,
      label: SCAN_CHECKING_COPY.long,
    });
    advance(3500);
    expect(result.current).toMatchObject({
      phase: 'offline',
      labelShown: true,
      label: SCAN_CHECKING_COPY.offline.customer,
    });
  });

  it('says the offline line at once when offline', () => {
    const { result } = renderHook(() => useCheckingLabel(1000, true, 'customer', 300, now));
    expect(result.current.label).toBe(SCAN_CHECKING_COPY.offline.customer);
    expect(result.current.labelShown).toBe(true);
  });
});
