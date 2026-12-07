import { describe, expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/errors.ts';
import { rosterHash } from '../offline/hash.ts';
import { watch } from '../type-switch/state.ts';
import { createKioskController } from './controller.ts';
import { CONFIG } from './fixtures.test-support.ts';
import { createMemoryKioskStores } from './offline-store.ts';
import { fakeClock, fakeKioskServer } from './test-kit.ts';

// Idempotency ids of queued reads; named so the secret scan does not read `key: '<uuid>'` as a credential.
const READ_ID_1 = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a01';
const READ_ID_2 = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a02';
const READ_ID_3 = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a03';

const T0 = 5_000_000;
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function boot(
  stores: ReturnType<typeof createMemoryKioskStores>,
  batchUp: boolean,
  over: { scannerId?: string; onExit?: () => void; heartbeat?: () => unknown } = {},
) {
  const clock = fakeClock(T0);
  let revoked = false;
  const server = fakeKioskServer({
    'GET /scan/kiosk/config': () => CONFIG,
    'POST /scan/kiosk/heartbeat': () => over.heartbeat?.() ?? { configEpoch: 1, paused: false },
    'GET /scan/kiosk/live': () => ({ cursor: null, events: [] as unknown[] }),
    'GET /scan/kiosk/roster': async () => ({
      entries: [{ h: await rosterHash(CODE), status: 'active', state: null }],
      cursor: null,
      asOf: T0,
      validUntil: T0 + 3_600_000,
      sig: 's',
    }),
    'POST /scan/kiosk/staff/exit': () => {
      revoked = true;
      return { unpaired: true };
    },
    'POST /scan/kiosk/batch': (b) => {
      if (revoked)
        throw new ScanApiError({ status: 401, code: 'SCANNER_REVOKED', detail: 'revoked' });
      if (!batchUp) throw Object.assign(new Error('down'), { status: 0 });
      return {
        items: (b as { items: { idempotencyKey: string }[] }).items.map((i) => ({
          idempotencyKey: i.idempotencyKey,
          synced: true,
        })),
      };
    },
  });
  const controller = createKioskController({
    api: server.api,
    clock,
    scannerId: over.scannerId ?? 'sc1',
    offlineStores: stores,
    ...(over.onExit ? { onExit: over.onExit } : {}),
    camera: () => 'available',
    battery: async () => undefined,
  });
  return { server, controller, clock };
}

async function settled(
  k: ReturnType<typeof boot>,
  stores: ReturnType<typeof createMemoryKioskStores>,
) {
  await k.controller.start();
  await vi.waitFor(async () => expect((await stores.roster.all()).length).toBeGreaterThan(0));
  await k.clock.advance(10);
}

describe('the kiosk offline queue is kept', () => {
  it('survives a reload and drains on reconnect', async () => {
    const stores = createMemoryKioskStores();
    const one = boot(stores, false);
    await one.controller.start();
    await vi.waitFor(() => expect(one.controller.getState().rosterQualifies).toBe(true));
    one.controller.dispatch({ type: 'net', online: false });
    one.controller.read(CODE, 'camera');
    await vi.waitFor(async () => expect(await stores.queue.all()).toHaveLength(1));
    one.controller.stop();

    // A new controller on the same stores: the read is still queued, and goes up once online.
    const two = boot(stores, true);
    await two.controller.start();
    await vi.waitFor(() => expect(two.server.called('POST', '/scan/kiosk/batch')).toHaveLength(1));
    expect(two.server.called('POST', '/scan/kiosk/batch')[0]?.body).toMatchObject({
      items: [{ code: CODE, method: 'camera' }],
    });
    await vi.waitFor(async () => expect(await stores.queue.all()).toHaveLength(0));
    two.controller.stop();
  });

  it('neither queues nor welcomes a read that is not on the list', async () => {
    const stores = createMemoryKioskStores();
    const k = boot(stores, true);
    await k.controller.start();
    await vi.waitFor(() => expect(k.controller.getState().rosterQualifies).toBe(true));
    k.controller.dispatch({ type: 'net', online: false });
    k.controller.read('ZYXWVUTSRQPONMLKJIHGFEDCBA', 'camera');
    await vi.waitFor(() =>
      expect(k.controller.getState().screen).toMatchObject({
        s: 'view',
        view: { screen: 'see_desk' },
      }),
    );
    // A refused read is not queued as listed.
    expect((await stores.queue.all()).filter((r) => r.door === 'listed')).toHaveLength(0);
    k.controller.dispatch({ type: 'net', online: true });
    expect(k.server.called('POST', '/scan/kiosk/batch')).toHaveLength(0);
  });

  it('wipes what another scanner left on the device', async () => {
    const stores = createMemoryKioskStores();
    const one = boot(stores, false);
    await one.controller.start();
    await vi.waitFor(() => expect(one.controller.getState().rosterQualifies).toBe(true));
    one.controller.dispatch({ type: 'net', online: false });
    one.controller.read(CODE, 'camera');
    await vi.waitFor(async () => expect(await stores.queue.all()).toHaveLength(1));
    one.controller.stop();

    const two = boot(stores, false, { scannerId: 'sc2' });
    await two.controller.start();
    expect(await stores.queue.all()).toHaveLength(0);
    expect(await stores.scope.get('scanner')).toBe('sc2');
    two.controller.stop();
  });

  it('keeps unsent rows but clears the list when staff exit, after sending what is queued', async () => {
    const stores = createMemoryKioskStores();
    const onExit = vi.fn();
    const k = boot(stores, true, { onExit });
    await settled(k, stores);
    await stores.queue.set(READ_ID_1, {
      key: READ_ID_1,
      scannerId: 'sc1',
      code: CODE,
      method: 'camera',
      clientTs: T0,
      door: 'listed',
    });
    await k.controller.staff.exit('123456');
    expect(k.server.called('POST', '/scan/kiosk/batch').length).toBeGreaterThan(0);
    // The batch answered, so the queue is empty; the list is gone either way.
    expect(await stores.queue.all()).toHaveLength(0);
    expect(await stores.roster.all()).toHaveLength(0);
    expect(await stores.meta.get('roster')).toBeUndefined();
    expect(onExit).toHaveBeenCalledTimes(1);
    k.controller.stop();
  });

  it('wipes when the device is unpaired or revoked', async () => {
    const stores = createMemoryKioskStores();
    const onExit = vi.fn();
    let gone = false;
    const k = boot(stores, true, {
      onExit,
      heartbeat: () => {
        if (gone) throw new ScanApiError({ status: 401, code: 'SCANNER_REVOKED', detail: 'gone' });
        return null;
      },
    });
    await settled(k, stores);
    gone = true;
    await k.clock.advance(120_000);
    await vi.waitFor(() => expect(onExit).toHaveBeenCalled());
    expect(await stores.roster.all()).toHaveLength(0);
    expect(await stores.queue.all()).toHaveLength(0);
    k.controller.stop();
  });

  it('keeps scan codes sealed at rest', async () => {
    const { sealQueue } = await import('./offline-seal.ts');
    const { createMemoryKeyValue } = await import('../offline/wipe.ts');
    const raw = createMemoryKeyValue<import('../offline/queue-store.ts').QueueRow>();
    const keys = createMemoryKeyValue<CryptoKey>();
    const q = sealQueue(raw, keys);
    const row = {
      key: 'a',
      scannerId: 'sc1',
      code: CODE,
      method: 'camera',
      clientTs: 1,
      door: 'listed',
    } as const;
    await q.set('a', row);
    expect(JSON.stringify(await raw.all())).not.toContain(CODE);
    expect(await q.all()).toEqual([row]);
    await keys.clear();
    expect(await q.all()).toEqual([]);
    expect(await raw.all()).toHaveLength(0);
  });

  it('skips a scanner-sealed row and keeps it, drops one with neither code nor seal', async () => {
    const { sealQueue } = await import('./offline-seal.ts');
    const { createMemoryKeyValue } = await import('../offline/wipe.ts');
    const raw = createMemoryKeyValue<import('../offline/queue-store.ts').QueueRow>();
    const q = sealQueue(raw, createMemoryKeyValue<CryptoKey>());
    const base = { scannerId: 'sc1', clientTs: 1, door: 'listed' } as const;
    await raw.set('sealed', { ...base, key: 'sealed', sealed: { kid: 'k' } } as never);
    await raw.set('bare', { ...base, key: 'bare' } as never);
    const mine = { ...base, key: 'mine', code: CODE, method: 'camera' } as const;
    await q.set('mine', mine);
    expect(await q.all()).toEqual([mine]);
    expect(await q.get('sealed')).toBeUndefined();
    expect(await q.get('bare')).toBeUndefined();
    const left = (await raw.all()).map((r) => r.key).sort();
    expect(left).toEqual(['mine', 'sealed']);
  });

  it('opens rows staff queued unsealed, even a URL code, and shares one key between reads', async () => {
    const { sealQueue } = await import('./offline-seal.ts');
    const { createMemoryKeyValue } = await import('../offline/wipe.ts');
    type Row = import('../offline/queue-store.ts').QueueRow;
    // Async and cloning, as IndexedDB is; a failing `meta` read must not cost a row.
    const idbLike = <T>() => {
      const m = createMemoryKeyValue<T>();
      const tick = () => new Promise((r) => setTimeout(r, 1));
      return {
        ...m,
        set: async (k: string, v: T) => {
          await tick();
          return m.set(k, v);
        },
        get: async (k: string) => {
          await tick();
          return m.get(k);
        },
      };
    };
    const raw = idbLike<Row>();
    const keys = idbLike<CryptoKey>();
    const q = sealQueue(raw, keys);
    const base = { scannerId: 'sc1', method: 'camera', clientTs: 1, door: 'unverified' } as const;
    await raw.set('u1', { ...base, key: 'u1', code: 'https://x.test/p/ABC.DEF' });
    await raw.set('u2', { ...base, key: 'u2', code: CODE });
    await Promise.all([
      q.set('a', { ...base, key: 'a', code: 'A1' }),
      q.set('b', { ...base, key: 'b', code: 'B1' }),
    ]);
    const out = (await q.all()).map((r) => r.code).sort();
    expect(out).toEqual(['A1', 'B1', CODE, 'https://x.test/p/ABC.DEF'].sort());

    const flaky = { ...keys, get: async () => Promise.reject(new Error('idb')) };
    await expect(sealQueue(raw, flaky).all()).rejects.toThrow('idb');
    expect(await raw.all()).toHaveLength(4);
  });

  it('uploads a read staff answered by hand, with no stamp', async () => {
    const stores = createMemoryKioskStores();
    const k = boot(stores, true);
    await settled(k, stores);
    await stores.queue.set(READ_ID_2, {
      key: READ_ID_2,
      scannerId: 'sc1',
      code: CODE,
      method: 'camera',
      clientTs: T0,
      door: 'unverified',
    });
    k.controller.dispatch({ type: 'net', online: false });
    k.controller.dispatch({ type: 'net', online: true });
    await vi.waitFor(() =>
      expect(k.server.called('POST', '/scan/kiosk/batch').length).toBeGreaterThan(0),
    );
    const body = k.server.called('POST', '/scan/kiosk/batch')[0]?.body as { roster?: unknown };
    expect(body.roster).toBeUndefined();
    await vi.waitFor(async () => expect(await stores.queue.all()).toHaveLength(0));
    k.controller.stop();
  });

  it('a type switch hands the flush to a kick of the offline controller', async () => {
    const stores = createMemoryKioskStores();
    const k = boot(stores, true);
    await settled(k, stores);
    await stores.queue.set(READ_ID_3, {
      key: READ_ID_3,
      scannerId: 'sc1',
      code: CODE,
      method: 'camera',
      clientTs: T0,
      door: 'listed',
    });
    await watch.flush?.();
    expect(await stores.queue.all()).toHaveLength(0);
    k.controller.stop();
  });
});
