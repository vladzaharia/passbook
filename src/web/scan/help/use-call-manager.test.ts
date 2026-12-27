import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { sessionFixture } from '../boot/session.test-support.ts';
import {
  callManagerAvailable,
  callStatusOf,
  isHelpOff,
  NONE_HOLD_MS,
  useCallManager,
} from './use-call-manager.ts';
import type { UseHelp } from './use-help.ts';

const ready = (over: Parameters<typeof sessionFixture>[0] = {}) =>
  sessionFixture({ state: 'ready', approvals: true, help: { available: true }, ...over });

describe('callManagerAvailable', () => {
  it('shows on an open, paired scanner with approvals on', () => {
    expect(callManagerAvailable(ready(), true)).toBe(true);
  });
  it('hides, never disables, when help is not available', () => {
    expect(callManagerAvailable(ready({ state: 'not_open' }), true)).toBe(false);
    expect(callManagerAvailable(ready({ principal: 'admin' }), true)).toBe(false);
    expect(callManagerAvailable(ready(), false)).toBe(false);
  });
  it('hides up front when the server says help is unavailable or sends no flag', () => {
    expect(callManagerAvailable(ready({ help: { available: false } }), true)).toBe(false);
    expect(callManagerAvailable(ready({ help: undefined }), true)).toBe(false);
    expect(callManagerAvailable(ready({ approvals: false }), true)).toBe(true);
  });
  it('is never on a Screen or the kiosk', () => {
    const base = ready();
    for (const deviceRole of ['customer', 'monitor', 'kiosk'] as const) {
      const scanner = base.scanner && { ...base.scanner, deviceRole };
      expect(callManagerAvailable({ ...base, scanner } as never, true)).toBe(false);
    }
  });
});

describe('callStatusOf', () => {
  it('keeps waiting, claimed and none, and clears the rest', () => {
    expect(callStatusOf({ s: 'waiting' })).toBe('waiting');
    expect(callStatusOf({ s: 'claimed', name: 'Maya R.' })).toBe('claimed');
    expect(callStatusOf({ s: 'none' })).toBe('none');
    for (const s of ['idle', 'handled', 'cancelled', 'expired'] as const)
      expect(callStatusOf({ s })).toBe('idle');
  });
});

describe('isHelpOff', () => {
  it('reads the help-off codes only', () => {
    expect(isHelpOff({ code: 'HELP_FORBIDDEN' })).toBe(true);
    expect(isHelpOff({ code: 'HELP_LIMIT' })).toBe(false);
    expect(isHelpOff(new Error('x'))).toBe(false);
  });
});

describe('useCallManager with nobody to answer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const help = (scannerHelp: { s: string }, cancel: () => Promise<void>) =>
    ({
      store: { cancelScannerHelp: cancel },
      snapshot: { scannerHelp, mine: [] },
    }) as unknown as UseHelp;

  it('says so at once, releases the request, and folds after the hold', async () => {
    const cancel = vi.fn(async () => undefined);
    const { result, rerender } = renderHook((p: UseHelp) => useCallManager(p), {
      initialProps: help({ s: 'none' }, cancel),
    });
    expect(result.current.status).toBe('none');
    await act(async () => undefined);
    expect(cancel).toHaveBeenCalledTimes(1);
    // The server's answer to the cancel: the request is gone from the screen's view.
    rerender(help({ s: 'cancelled' }, cancel));
    expect(result.current.status).toBe('none');
    act(() => vi.advanceTimersByTime(NONE_HOLD_MS - 1));
    expect(result.current.status).toBe('none');
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.status).toBe('idle');
  });
});
it('uses only the explicit, current referral and never raises an ordinary call after cancellation', async () => {
  const raiseScannerHelp = vi.fn().mockResolvedValue(undefined);
  const help = {
    store: { raiseScannerHelp, cancelScannerHelp: vi.fn() },
    snapshot: { scannerHelp: { s: 'idle' }, mine: [] },
  } as unknown as UseHelp;
  const referral = { dispatchRef: 'A'.repeat(43), expiresAt: 10000 };
  const take = vi
    .fn()
    .mockRejectedValueOnce(new DOMException('Expired', 'AbortError'))
    .mockResolvedValueOnce(referral);
  const { result } = renderHook(() => useCallManager(help, take));
  await act(async () => {
    result.current.call();
  });
  expect(raiseScannerHelp).not.toHaveBeenCalled();
  await act(async () => {
    result.current.call();
  });
  expect(raiseScannerHelp).toHaveBeenCalledWith({ referral });
});
