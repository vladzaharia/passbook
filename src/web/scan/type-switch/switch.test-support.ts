import { vi } from 'vitest';
import type { ScanDeviceCapabilities } from '../../../shared/contracts/scanning-sessions.ts';
import { createScanApi } from '../api/scan-api.ts';
import { createMemoryQueueStore, type QueueStore } from '../offline/queue-store.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import { requestTypeCheck, watch } from './state.ts';
import { createTypeSwitch } from './switch.ts';

const caps = { width: 1, height: 1 } as unknown as ScanDeviceCapabilities;
export const problem = (status: number, code: string, extra: object = {}) =>
  new Response(JSON.stringify({ code, ...extra }), { status });
export const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

export function memoryStore() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

export function harness(
  responses: (method: string, path: string) => Response | Promise<Response>,
  opts: {
    width?: number;
    onUnknown?: (slate: unknown) => void;
    flush?: () => Promise<boolean>;
    drain?: () => Promise<void>;
    queue?: QueueStore;
    now?: () => number;
  } = {},
) {
  const calls: { method: string; path: string; headers: Record<string, string>; body?: unknown }[] =
    [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace('/api/v1/scan', '');
    calls.push({
      method: init.method ?? 'GET',
      path,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    });
    return responses(init.method ?? 'GET', path);
  });
  let sw: ReturnType<typeof createTypeSwitch> | null = null;
  const api = createScanApi({
    fetch: fetchFn as unknown as typeof fetch,
    csrf: () => 'csrf',
    sleep: async () => {},
    type: () => watch.type,
    typeChanged: requestTypeCheck,
  });
  const waits: number[] = [];
  const reload = vi.fn();
  const wipe = vi.fn(async (_target: string) => {});
  const store = memoryStore();
  const kept = memoryStore();
  sw = createTypeSwitch({
    api,
    reload,
    revoked: vi.fn(),
    wipe,
    drain: opts.drain ?? (async () => {}),
    flushQueue: opts.queue ? undefined : (opts.flush ?? (async () => true)),
    queue: opts.queue,
    wait: async (ms) => void waits.push(ms),
    kept,
    capabilities: () => caps,
    size: () => ({ width: opts.width ?? 1200, height: 800 }),
    store,
    now: opts.now ?? (() => 1_000_000),
    onUnknown: opts.onUnknown,
  });
  const unbind = () => undefined;
  return { api, calls, fetchFn, reload, wipe, store, kept, sw, unbind, waits };
}

export const appliedOf = (call?: { body?: unknown }) =>
  (call?.body as { applied?: unknown } | undefined)?.applied;

export const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(0);
};

export const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    key: `01900000-0000-7000-8000-${String(i).padStart(12, '0')}`,
    scannerId: 's1',
    code: `c${i}`,
    method: 'camera' as const,
    clientTs: i,
    door: 'unverified' as const,
  }));

export async function queueOf(n: number) {
  const queue = createMemoryQueueStore(createMemoryKeyValue());
  for (const row of rows(n)) await queue.add(row);
  return queue;
}
