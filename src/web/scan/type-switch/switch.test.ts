import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanDeviceCapabilities } from '../../../shared/contracts/scanning-sessions.ts';
import { ScanApiError } from '../api/errors.ts';
import { createScanApi } from '../api/scan-api.ts';
import { createKioskApi } from '../kiosk/api.ts';
import { PENDING_KEY } from './pending.ts';
import { believe, believedType, bindTypeCheck, requestTypeCheck, watch } from './state.ts';
import { createTypeSwitch, RELOADED_KEY } from './switch.ts';

const caps = { width: 1, height: 1 } as unknown as ScanDeviceCapabilities;
const problem = (status: number, code: string, extra: object = {}) =>
  new Response(JSON.stringify({ code, ...extra }), { status });
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

function memoryStore() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

function harness(
  responses: (method: string, path: string) => Response | Promise<Response>,
  opts: { width?: number; onUnknown?: (slate: unknown) => void } = {},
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
    type: believedType,
    typeChanged: requestTypeCheck,
  });
  const reload = vi.fn();
  const wipe = vi.fn(async () => {});
  const store = memoryStore();
  sw = createTypeSwitch({
    api,
    reload,
    revoked: vi.fn(),
    wipe,
    drain: async () => {},
    capabilities: () => caps,
    size: () => ({ width: opts.width ?? 1200, height: 800 }),
    store,
    now: () => 1_000_000,
    onUnknown: opts.onUnknown,
  });
  const unbind = bindTypeCheck((res) => void (res ? sw?.conflict(res) : sw?.check()));
  return { api, calls, fetchFn, reload, wipe, store, sw, unbind };
}

const appliedOf = (call?: { body?: unknown }) =>
  (call?.body as { applied?: unknown } | undefined)?.applied;

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  believe(undefined);
  watch.frozen = false;
});

describe('type header', () => {
  it('rides every request kind, kiosk calls included', async () => {
    believe('operator');
    const h = harness((_m, path) => (path === '/session' ? ok({}) : ok({})));
    h.unbind();
    await h.api.request('GET', '/session', null);
    await h.api.request('POST', '/actions', null, {});
    await h.api.request('DELETE', '/staff', null);
    await h.api.request('POST', '/device', null, {});
    await createKioskApi(h.api)
      .heartbeat({ screen: 'home', camera: 'unknown' })
      .catch(() => undefined);
    expect(h.calls.map((c) => c.headers['x-scan-type'])).toEqual(Array(5).fill('operator'));
  });

  it('is absent before the first session names a type', async () => {
    const h = harness(() => ok({}));
    h.unbind();
    await h.api.request('GET', '/session', null);
    expect(h.calls[0]?.headers['x-scan-type']).toBeUndefined();
  });
});

describe('switch', () => {
  it('409 DEVICE_TYPE_CHANGED reads the type, applies it and reloads once', async () => {
    believe('scanner');
    const h = harness((_method, path) => {
      if (path === '/device/type') return ok({ type: 'kiosk', configEpoch: 7, suspended: false });
      if (path === '/device') return ok({});
      return problem(409, 'DEVICE_TYPE_CHANGED');
    });
    await expect(h.api.request('POST', '/actions', null, {})).rejects.toBeInstanceOf(ScanApiError);
    await flush();
    expect(h.calls.filter((c) => c.path === '/actions')).toHaveLength(1);
    expect(h.wipe).toHaveBeenCalledWith('kiosk');
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.store.map.has(PENDING_KEY)).toBe(false);
    await h.sw.check();
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it.each(['scanner', 'operator', 'customer', 'kiosk'] as const)(
    'reports applied for %s',
    async (target) => {
      believe(target === 'scanner' ? 'kiosk' : 'scanner');
      const h = harness((_m, path) =>
        path === '/device/type' ? ok({ type: target, configEpoch: 3, suspended: false }) : ok({}),
      );
      h.unbind();
      await h.sw.check();
      const report = h.calls.find((c) => c.path === '/device');
      expect(report?.method).toBe('POST');
      expect(appliedOf(report)).toEqual({
        type: target,
        configEpoch: 3,
        ok: true,
      });
      expect(h.reload).toHaveBeenCalledTimes(1);
    },
  );

  it('a narrow Operator reports the Scanner fallback and still applies', async () => {
    believe('scanner');
    const h = harness(
      (_m, path) =>
        path === '/device/type'
          ? ok({ type: 'operator', configEpoch: 1, suspended: false })
          : ok({}),
      { width: 400 },
    );
    h.unbind();
    await h.sw.check();
    const report = h.calls.find((c) => c.path === '/device');
    expect(appliedOf(report)).toMatchObject({
      ok: true,
      fallback: 'scanner',
      reason: 'operator-too-small',
    });
  });

  it('keeps an unconfirmed applied answer for the next page', async () => {
    believe('scanner');
    const h = harness((_m, path) =>
      path === '/device/type'
        ? ok({ type: 'kiosk', configEpoch: 2, suspended: false })
        : problem(500, 'boom'),
    );
    h.unbind();
    await h.sw.check();
    expect(JSON.parse(h.store.map.get(PENDING_KEY) ?? '{}')).toMatchObject({ type: 'kiosk' });
    expect(h.reload).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the stored type is the believed one', async () => {
    believe('kiosk');
    const h = harness(() => ok({ type: 'kiosk', configEpoch: 2, suspended: false }));
    h.unbind();
    await h.sw.check();
    expect(h.wipe).not.toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('an unknown type shows the slate, reports unknown-type and never reloads', async () => {
    believe('scanner');
    const slate = vi.fn();
    const h = harness(
      (_m, path) =>
        path === '/device/type'
          ? ok({ type: 'hologram', configEpoch: 9, suspended: false })
          : ok({}),
      { onUnknown: slate },
    );
    h.unbind();
    await h.sw.check();
    await flush();
    expect(slate).toHaveBeenCalledWith(expect.anything());
    expect(h.wipe).not.toHaveBeenCalled();
    expect(h.reload).not.toHaveBeenCalled();
    const report = h.calls.find((c) => c.path === '/device');
    expect(appliedOf(report)).toMatchObject({
      ok: false,
      reason: 'unknown-type',
    });
  });

  it('a read that keeps failing backs off and never reloads', async () => {
    believe('scanner');
    const h = harness(() => problem(500, 'boom'));
    h.unbind();
    await h.sw.check();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const reads = h.calls.filter((c) => c.path === '/device/type').length;
    expect(reads).toBeGreaterThan(2);
    expect(reads).toBeLessThan(20);
    expect(h.reload).not.toHaveBeenCalled();
    expect(h.wipe).not.toHaveBeenCalled();
    h.sw.stop();
  });

  it('a failed wipe is retried, never reloaded', async () => {
    believe('scanner');
    const h = harness((_m, path) =>
      path === '/device/type' ? ok({ type: 'kiosk', configEpoch: 2, suspended: false }) : ok({}),
    );
    h.unbind();
    h.wipe.mockRejectedValue(new Error('idb'));
    await h.sw.check();
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.wipe.mock.calls.length).toBeGreaterThan(1);
    expect(h.reload).not.toHaveBeenCalled();
    const failed = h.calls.filter((c) => c.path === '/device');
    expect(appliedOf(failed[0])).toMatchObject({
      ok: false,
      reason: 'error',
    });
    h.sw.stop();
  });

  it('does not reload twice into the same type', async () => {
    believe('scanner');
    const h = harness((_m, path) =>
      path === '/device/type' ? ok({ type: 'kiosk', configEpoch: 2, suspended: false }) : ok({}),
    );
    h.unbind();
    h.store.setItem(RELOADED_KEY, 'kiosk@1000000');
    await h.sw.check();
    expect(h.reload).not.toHaveBeenCalled();
    expect(h.wipe).not.toHaveBeenCalled();
    h.sw.stop();
  });

  it('a 401 with a revoke reason hands back to the session; without one it does nothing', async () => {
    believe('kiosk');
    const revoked = vi.fn();
    const calls: number[] = [];
    let body: object = { reason: 'unpaired' };
    const api = createScanApi({
      fetch: (async () => {
        calls.push(1);
        return problem(401, 'SCANNER_REVOKED', body);
      }) as unknown as typeof fetch,
      csrf: () => undefined,
    });
    const sw = createTypeSwitch({ api, reload: vi.fn(), revoked, store: memoryStore() });
    await sw.check();
    expect(revoked).toHaveBeenCalledTimes(1);
    body = {};
    await sw.check();
    expect(revoked).toHaveBeenCalledTimes(1);
    sw.stop();
  });
});
