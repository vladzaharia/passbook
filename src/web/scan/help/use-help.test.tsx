import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import type { ScanApi } from '../api/scan-api.ts';
import { req } from './help-store.test-support.ts';
import { REQUESTER_POLL_MS, RESPONDER_POLL_MS } from './help-store.ts';
import { useHelp } from './use-help.ts';

function setup(props: { up?: boolean; responder?: boolean; enabled?: boolean } = {}) {
  const close = vi.fn();
  const connect = vi.fn((_deps: unknown) => ({ close }));
  const api = {
    listHelp: vi.fn(async () => ({ items: [] })),
    helpDetail: vi.fn(async () => ({ request: req(), card: {} })),
  } as unknown as ScanApi;
  const initial = { up: false, responder: true, enabled: true, ...props };
  const hook = renderHook(
    (p: typeof initial) =>
      useHelp({
        api,
        hub: { connect: connect as never, up: p.up },
        responder: p.responder,
        enabled: p.enabled,
      }),
    { initialProps: initial },
  );
  return {
    api,
    close,
    connect,
    hook,
    initial,
    lists: () => vi.mocked(api.listHelp).mock.calls.length,
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useHelp', () => {
  it('polls the open list while the hub is away, and not while it is up', async () => {
    const { hook, initial, lists } = setup();
    await vi.advanceTimersByTimeAsync(RESPONDER_POLL_MS + 1);
    const calls = lists();
    expect(calls).toBe(1);
    hook.rerender({ ...initial, up: true });
    await vi.advanceTimersByTimeAsync(RESPONDER_POLL_MS * 3);
    expect(lists()).toBe(calls);
  });

  it('re-checks the hub state when the poll fires', async () => {
    const { hook, initial, lists } = setup({ responder: false });
    // Nothing waits, so the schedule is idle; a responder poll is not due.
    await vi.advanceTimersByTimeAsync(REQUESTER_POLL_MS * 2);
    const before = lists();
    hook.rerender({ ...initial, responder: true });
    await vi.advanceTimersByTimeAsync(REQUESTER_POLL_MS - 1);
    hook.rerender({ ...initial, responder: true, up: true });
    await vi.advanceTimersByTimeAsync(RESPONDER_POLL_MS);
    expect(lists()).toBe(before);
  });

  it('reuses connect while props are stable, and unmount clears every timer', async () => {
    const { close, connect, hook, initial, lists } = setup();
    hook.rerender({ ...initial });
    hook.rerender({ ...initial, responder: false });
    expect(connect).toHaveBeenCalledTimes(1);
    hook.unmount();
    expect(close).toHaveBeenCalledTimes(1);
    const calls = lists();
    await vi.advanceTimersByTimeAsync(RESPONDER_POLL_MS * 4);
    expect(lists()).toBe(calls);
    expect(vi.getTimerCount()).toBe(0);
  });
});
