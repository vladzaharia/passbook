import { vi } from 'vitest';
import type { ScanDeviceCapabilities } from '../../../shared/contracts/scanning-sessions.ts';
import { createScanApi } from '../api/scan-api.ts';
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
  sw = createTypeSwitch({
    api,
    reload,
    revoked: vi.fn(),
    wipe,
    drain: opts.drain ?? (async () => {}),
    flushQueue: opts.flush ?? (async () => true),
    wait: async (ms) => void waits.push(ms),
    kept: memoryStore(),
    capabilities: () => caps,
    size: () => ({ width: opts.width ?? 1200, height: 800 }),
    store,
    now: () => 1_000_000,
    onUnknown: opts.onUnknown,
  });
  const unbind = () => undefined;
  return { api, calls, fetchFn, reload, wipe, store, sw, unbind, waits };
}

export const appliedOf = (call?: { body?: unknown }) =>
  (call?.body as { applied?: unknown } | undefined)?.applied;

export const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(0);
};
