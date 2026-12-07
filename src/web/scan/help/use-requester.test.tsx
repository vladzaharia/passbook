import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { req } from './help-store.test-support.ts';
import { APPROVED_SHOWN_MS, useRequesterHelp } from './use-requester.ts';

const BODY = { kind: 'approval', topic: 'act' } as const;

function setup(responders = 2) {
  const api = {
    raiseHelp: vi.fn(async () => ({ request: req(), responders })),
    cancelHelp: vi.fn(async () => req({ state: 'cancelled', version: 1 })),
    listHelp: vi.fn(async () => ({ items: [] })),
    helpDetail: vi.fn(async () => ({ request: req(), card: {} })),
  } as unknown as ScanApi;
  const onDone = vi.fn();
  const hub = { up: true, connect: vi.fn(() => ({ close: vi.fn() })) };
  const hook = renderHook(
    (p: { holdKey: string | null }) =>
      useRequesterHelp({
        api,
        hub: hub as never,
        enabled: true,
        holdKey: p.holdKey,
        raise: () => BODY as never,
        alerts: 'ring',
        onDone,
      }),
    { initialProps: { holdKey: 'a' as string | null } },
  );
  return { api, hook, onDone };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(2000);
});
afterEach(() => vi.useRealTimers());

describe('useRequesterHelp', () => {
  it('raises, then waits; Cancel cancels the request', async () => {
    const { api, hook } = setup();
    expect(hook.result.current.stage.s).toBe('idle');
    await act(async () => hook.result.current.ask());
    expect(hook.result.current.stage.s).toBe('waiting');
    await act(async () => hook.result.current.cancel());
    expect(api.cancelHelp).toHaveBeenCalledWith('h1');
    expect(hook.result.current.stage.s).toBe('cancelled');
  });

  it('reaching nobody shows the PIN fallback', async () => {
    const { hook } = setup(0);
    await act(async () => hook.result.current.ask());
    expect(hook.result.current.stage.s).toBe('none');
  });

  it('a new scan ends the ask: the open request is cancelled and nothing carries over', async () => {
    const { api, hook } = setup();
    await act(async () => hook.result.current.ask());
    await act(async () => hook.rerender({ holdKey: 'b' }));
    expect(api.cancelHelp).toHaveBeenCalledWith('h1');
    expect(hook.result.current.stage.s).toBe('idle');
  });

  it('an idle reset (no hold) ends it the same way', async () => {
    const { api, hook } = setup();
    await act(async () => hook.result.current.ask());
    await act(async () => hook.rerender({ holdKey: null }));
    expect(api.cancelHelp).toHaveBeenCalledOnce();
    expect(hook.result.current.stage.s).toBe('idle');
  });

  it('logs a failed cancel with a stable code, and stays quiet for a 404 or a dropped connection', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { api, hook } = setup();
    await act(async () => hook.result.current.ask());
    vi.mocked(api.cancelHelp).mockRejectedValueOnce({ status: 404 });
    await act(async () => hook.result.current.cancel());
    vi.mocked(api.cancelHelp).mockRejectedValueOnce({ status: 0 });
    await act(async () => hook.result.current.cancel());
    expect(log).not.toHaveBeenCalled();
    vi.mocked(api.cancelHelp).mockRejectedValueOnce({ status: 500 });
    await act(async () => hook.result.current.cancel());
    expect(log).toHaveBeenCalledWith('scan.help.cancel_failed', { status: 500 });
    log.mockRestore();
  });

  it('logs a failed raise with a stable code', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { api, hook } = setup();
    vi.mocked(api.raiseHelp).mockRejectedValueOnce({ status: 500 });
    await act(async () => hook.result.current.ask());
    expect(log).toHaveBeenCalledWith('scan.help.raise_failed', { status: 500 });
    log.mockRestore();
  });

  it('lets the hold go once Approved has been shown', async () => {
    const { api, hook, onDone } = setup();
    vi.mocked(api.raiseHelp).mockResolvedValue({
      request: req({ state: 'used' }),
      responders: 1,
    });
    await act(async () => hook.result.current.ask());
    expect(hook.result.current.stage.s).toBe('approved');
    await act(async () => vi.advanceTimersByTimeAsync(APPROVED_SHOWN_MS - 1));
    expect(onDone).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(onDone).toHaveBeenCalledOnce();
  });
});
