import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';

const s = vi.hoisted(() => ({
  opts: null as null | { onOpen(): void; onClose(): void; onNudge(n: unknown): void },
  close: vi.fn(),
}));
vi.mock('../enroll/device-socket.ts', () => ({
  deviceSocketUrl: () => 'ws://x',
  connectDeviceSocket: (o: never) => {
    s.opts = o;
    return { close: s.close };
  },
}));

import { useTagJob } from './use-tag-job.ts';

const job = {
  id: 'j1',
  kind: 'write',
  state: 'pending',
  takeOver: false,
  targetCount: 1,
  doneCount: 0,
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
});

function setup(over: { busy?: boolean; enabled?: boolean } = {}) {
  const api = {
    currentTagJob: vi.fn(async () => ({ job })),
    shownTagJob: vi.fn(async () => undefined),
    abortTagWrite: vi.fn(),
    cancelTagJob: vi.fn(async () => undefined),
    putTagDeviceCaps: vi.fn(async () => undefined),
  };
  const onClosed = vi.fn();
  const hook = renderHook(
    (p: { busy: boolean }) =>
      useTagJob({
        api: api as never,
        enabled: over.enabled ?? true,
        busy: p.busy,
        bridge,
        toFail: () => ({ error: 'network' }),
        onClosed,
      }),
    { initialProps: { busy: over.busy ?? false } },
  );
  return { api, onClosed, ...hook };
}

describe('useTagJob', () => {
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
    expect(t.result.current.state.phase).toBe('idle');
    expect(t.onClosed).toHaveBeenCalledTimes(1);
  });

  it('waits for the busy signal to clear', async () => {
    const t = setup({ busy: true });
    act(() => s.opts?.onOpen());
    await tick();
    expect(t.result.current.state.phase).toBe('ringing');
    t.rerender({ busy: false });
    await tick();
    expect(t.result.current.state.phase).toBe('failed');
  });

  it('closes the socket on unmount', () => {
    const t = setup();
    t.unmount();
    expect(s.close).toHaveBeenCalled();
  });
});
