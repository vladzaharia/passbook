import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import '../../lib/test-utils.tsx';
import { createLazyScanApi } from '../api/lazy-api.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { ScanAppView } from '../app.tsx';
import { sessionFixture } from '../boot/session.test-support.ts';
import { capsuleOf } from '../loop-capsule.ts';
import { initialState } from '../machine/initial-state.ts';
import { staticStore } from '../machine/static-store.ts';
import { ScanStoreContext } from '../machine/use-scan-machine.ts';
import type { KeyBridge } from './perform-key.ts';
import { performKeyOn, useDeviceKeyJob } from './use-device-key-job.tsx';

const s = vi.hoisted(() => ({
  onOpen: null as null | (() => void),
  onNudge: null as null | ((n: unknown) => void),
}));
const connect = ((o: { onOpen(): void; onNudge(n: unknown): void }) => {
  s.onOpen = o.onOpen;
  s.onNudge = o.onNudge;
  return { close: vi.fn() };
}) as never;

const KEY_JOB = {
  id: '01900000-0000-7000-8000-0000000000cc',
  kind: 'key',
  state: 'active',
  takeOver: false,
  targetCount: 10,
  doneCount: 2,
  expiresAt: Date.now() + 120_000,
  binding: null,
};
const bridgeView = {
  features: () => [],
  native: () => undefined,
  readers: () => [],
  webNfc: () => false,
  subscribe: () => () => undefined,
};
/** A bridge whose tap never comes: the job waits for a tag until it is cancelled. */
const waitingBridge = (): KeyBridge =>
  ({
    transport: 'builtin',
    open: ({ signal }: { signal: AbortSignal }) =>
      new Promise((resolve) =>
        signal.addEventListener('abort', () => resolve({ type: 'aborted' })),
      ),
    end: vi.fn(),
  }) as unknown as KeyBridge;

function setup(
  over: { shell?: boolean; role?: 'scan' | 'customer'; compact?: boolean; client?: ScanApi } = {},
) {
  const compact = vi.fn(async () => ({ type: 'aborted' as const }));
  const api = {
    currentTagJob: vi.fn(async () => ({
      job:
        over.compact !== undefined
          ? {
              ...KEY_JOB,
              kind: 'write',
              ...(over.compact ? { compact: true } : {}),
              passTitle: 'Public skating',
              targetCount: 1,
              doneCount: 0,
            }
          : KEY_JOB,
    })),
    shownTagJob: vi.fn(async () => undefined),
    abortItem: vi.fn(),
    cancelTagJob: vi.fn(async () => undefined),
    putTagDeviceCaps: vi.fn(async () => undefined),
  };
  const bridge = vi.fn((t: string) => (t === 'builtin' ? waitingBridge() : null));
  const runtime = {
    keying: {
      shell: over.shell ?? true,
      bridge,
      compactBridge: () => ({ open: compact }),
      view: bridgeView,
    },
  } as never;
  const base = sessionFixture();
  const session: ScanSession = {
    ...base,
    scanner: base.scanner
      ? {
          ...base.scanner,
          mode: over.compact !== undefined ? 'test' : 'live',
          deviceRole: over.role ?? 'scan',
        }
      : null,
  };
  // The nearest real container: the hook, the capsule builder and the app shell that ScanLoop composes.
  function Host() {
    const [store] = useState(() => staticStore(initialState(Date.now()), Date.now()));
    const job = useDeviceKeyJob({
      runtime,
      session,
      api: over.client ?? ({ tagJobs: api } as never),
      hub: { up: true, connect },
      busy: false,
    });
    return (
      <ScanStoreContext.Provider value={store}>
        <ScanAppView
          screen={{ s: 'loop' }}
          capsule={capsuleOf({
            ...{ session, logoUrl: null, menu: null, s: initialState(Date.now()), auto: true },
            direction: null,
            keying: job.keying,
            compact: job.handle.state.job?.compact === true,
            chips: null,
            onTitle: () => undefined,
          })}
          camera={<div />}
          card={job.card}
        />
      </ScanStoreContext.Provider>
    );
  }
  return { api, bridge, compact, ...render(<Host />) };
}
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

beforeEach(() => vi.clearAllMocks());

describe('the device key job, mounted', () => {
  it.each(['key', 'write'] as const)(
    'forwards %s device calls through the production lazy namespace',
    async (kind) => {
      const calls: string[] = [];
      const job = {
        ...KEY_JOB,
        kind,
        passTitle: null,
        tagHint: null,
        holderInitials: null,
        lock: 'none',
        requestedByName: null,
        ...(kind === 'write'
          ? { compact: true, binding: 'pass', targetCount: 1, doneCount: 0 }
          : {}),
      };
      const client = createLazyScanApi({
        csrf: () => 'fixture',
        fetch: async (url, init) => {
          calls.push(`${init?.method} ${String(url)}`);
          return String(url).endsWith('/current')
            ? Response.json({ job })
            : new Response(null, { status: 204 });
        },
      });
      setup({ client, ...(kind === 'write' ? { compact: true } : {}) });
      act(() => s.onOpen?.());
      await screen.findByTestId('scan-key-overlay');
      await waitFor(() => expect(calls).toContain(`POST /api/v1/scan/tag-jobs/${job.id}/shown`));
      expect(calls).toContain('PUT /api/v1/scan/tag-devices/me');
      expect(calls).toContain('GET /api/v1/scan/tag-jobs/current');
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(calls).toContain(`POST /api/v1/scan/tag-jobs/${job.id}/cancel`));
    },
  );

  it('shows the overlay and "Keying tags", and gives the capsule back when Cancel ends the job', async () => {
    const t = setup();
    await tick();
    act(() => s.onOpen?.());
    await tick();
    expect(await screen.findByTestId('scan-key-overlay')).toBeTruthy();
    expect(screen.getByTestId('scan-capsule').textContent).toContain('Keying tags');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await tick();
    expect(t.api.cancelTagJob).toHaveBeenCalled();
    expect(screen.queryByTestId('scan-key-overlay')).toBeNull();
    expect(screen.getByTestId('scan-capsule').textContent).not.toContain('Keying tags');
  });

  it('waits for the same Test job to be signed before showing it or requesting a tap', async () => {
    const state = { compact: false };
    const t = setup(state);
    await tick();
    act(() => s.onOpen?.());
    await tick();
    expect(t.api.shownTagJob).not.toHaveBeenCalled();
    expect(t.api.cancelTagJob).not.toHaveBeenCalled();
    expect(screen.queryByTestId('scan-key-overlay')).toBeNull();
    const nudge = () => s.onNudge?.({ kind: 'tagJob', id: KEY_JOB.id, takeOver: false });
    act(nudge);
    await tick();
    expect(t.api.shownTagJob).not.toHaveBeenCalled();
    state.compact = true;
    act(nudge);
    await tick();
    act(nudge);
    await tick();
    expect(t.api.shownTagJob).toHaveBeenCalledExactlyOnceWith(KEY_JOB.id);
    expect(t.compact).not.toHaveBeenCalled();
    expect(t.bridge).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Write or renew' }));
    await tick();
    expect(t.compact).toHaveBeenCalledOnce();
  });

  it('waits for an explicit Test write before opening the reader', async () => {
    const t = setup({ compact: true });
    await tick();
    act(() => s.onOpen?.());
    await tick();
    expect(t.compact).not.toHaveBeenCalled();
    expect(screen.getByTestId('scan-capsule').textContent).toContain('Writing Test tag');
    fireEvent.click(screen.getByRole('button', { name: 'Write or renew' }));
    await tick();
    expect(t.compact).toHaveBeenCalledOnce();
    expect(t.api.cancelTagJob).toHaveBeenCalled();
  });

  it('stays off outside a native shell and on a screen', async () => {
    const off = setup({ shell: false });
    await tick();
    expect(off.api.currentTagJob).not.toHaveBeenCalled();
    expect(screen.queryByTestId('scan-key-overlay')).toBeNull();
  });
});

describe('performKeyOn', () => {
  it('prefers the built-in reader, then USB, and does not run other kinds', async () => {
    const bridge = vi.fn((t: string) => (t === 'usb' ? waitingBridge() : null));
    const perform = performKeyOn({ bridge });
    const ctx = { signal: new AbortController().signal } as never;
    expect(await perform({ ...KEY_JOB, kind: 'write' } as never, ctx)).toEqual({
      type: 'unavailable',
    });
    expect(bridge).not.toHaveBeenCalled();
    const ac = new AbortController();
    const run = perform(KEY_JOB as never, { signal: ac.signal } as never);
    expect(bridge.mock.calls.map((c) => c[0])).toEqual(['builtin', 'usb']);
    ac.abort();
    await run;
  });
});
