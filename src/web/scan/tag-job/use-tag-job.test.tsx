import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';

const s = vi.hoisted(() => ({
  opts: null as null | { onOpen(): void; onNudge(n: unknown): void },
  close: vi.fn(),
  connects: 0,
}));
const connect = ((o: never) => {
  s.opts = o;
  s.connects += 1;
  return { close: s.close };
}) as never;
const socketCtor = vi.fn();

import { useTagJob } from './use-tag-job.ts';

const job = {
  id: 'j1',
  kind: 'write',
  state: 'pending',
  takeOver: false,
  targetCount: 1,
  doneCount: 0,
  expiresAt: Date.now() + 120_000,
};
const bridge = {
  features: () => [],
  native: () => undefined,
  readers: () => [],
  webNfc: () => false,
  subscribe: () => () => undefined,
};
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

beforeEach(() => {
  vi.clearAllMocks();
  s.opts = null;
  s.connects = 0;
  vi.stubGlobal('WebSocket', socketCtor);
});

function setup(over: { busy?: boolean; enabled?: boolean; bridge?: () => typeof bridge } = {}) {
  const api = {
    currentTagJob: vi.fn(async () => ({ job })),
    shownTagJob: vi.fn(async () => undefined),
    abortItem: vi.fn(),
    cancelTagJob: vi.fn(async () => undefined),
    putTagDeviceCaps: vi.fn(async () => undefined),
  };
  const onClosed = vi.fn();
  const hook = renderHook(
    (p: { busy: boolean; up: boolean }) =>
      useTagJob({
        api: api as never,
        enabled: over.enabled ?? true,
        busy: p.busy,
        bridge: over.bridge ? over.bridge() : bridge,
        connect,
        socketUp: p.up,
        toFail: () => ({ error: 'network' }),
        onClosed,
      }),
    { initialProps: { busy: over.busy ?? false, up: true as boolean } },
  );
  return { api, onClosed, ...hook };
}

describe('useTagJob', () => {
  it('uses the hub connect and opens no socket of its own', () => {
    setup();
    expect(s.connects).toBe(1);
    expect(socketCtor).not.toHaveBeenCalled();
  });

  it('a reconnect (socketUp false then true) does not restart the runner', async () => {
    const t = setup();
    act(() => s.opts?.onOpen());
    await tick();
    t.rerender({ busy: false, up: false });
    t.rerender({ busy: false, up: true });
    await tick();
    expect(s.connects).toBe(1);
    expect(t.api.putTagDeviceCaps).toHaveBeenCalledTimes(1);
    const reads = t.api.currentTagJob.mock.calls.length;
    act(() => s.opts?.onOpen());
    await tick();
    expect(t.api.currentTagJob.mock.calls.length).toBeGreaterThan(reads);
  });

  it('a new bridge object each render does not restart the runner', async () => {
    const t = setup({ bridge: () => ({ ...bridge }) });
    t.rerender({ busy: false, up: true });
    t.rerender({ busy: false, up: true });
    expect(s.connects).toBe(1);
    expect(s.close).not.toHaveBeenCalled();
  });

  it('reports capabilities on boot', () => {
    const t = setup();
    expect(t.api.putTagDeviceCaps).toHaveBeenCalledTimes(1);
  });

  it('does nothing while disabled', () => {
    const t = setup({ enabled: false });
    expect(s.opts).toBeNull();
    expect(t.api.putTagDeviceCaps).not.toHaveBeenCalled();
  });

  it('a nudge reads the job; with no perform seam it fails as not available, then dismiss closes', async () => {
    const t = setup();
    act(() => s.opts?.onNudge({ kind: 'tagJob', id: 'j1', expiresAt: 9, takeOver: false }));
    await tick();
    expect(t.result.current.state).toMatchObject({ phase: 'failed', code: 'TAG_UNSUPPORTED' });
    act(() => t.result.current.dismiss());
    await tick();
    expect(t.result.current.state.phase).toBe('idle');
    expect(t.onClosed).toHaveBeenCalledTimes(1);
  });

  it('waits for the busy signal to clear', async () => {
    const t = setup({ busy: true });
    act(() => s.opts?.onOpen());
    await tick();
    expect(t.result.current.state.phase).toBe('ringing');
    t.rerender({ busy: false, up: true });
    await tick();
    expect(t.result.current.state.phase).toBe('failed');
  });

  it('closes the socket on unmount', () => {
    const t = setup();
    t.unmount();
    expect(s.close).toHaveBeenCalled();
  });
});
