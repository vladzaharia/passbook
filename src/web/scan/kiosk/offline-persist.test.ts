import { describe, expect, it, vi } from 'vitest';
import { rosterHash } from '../offline/hash.ts';
import { createKioskController } from './controller.ts';
import { CONFIG } from './fixtures.test-support.ts';
import { createMemoryKioskStores } from './offline-store.ts';
import { fakeClock, fakeKioskServer } from './test-kit.ts';

const T0 = 5_000_000;
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function boot(stores: ReturnType<typeof createMemoryKioskStores>, batchUp: boolean) {
  const clock = fakeClock(T0);
  const server = fakeKioskServer({
    'GET /scan/kiosk/config': () => CONFIG,
    'POST /scan/kiosk/heartbeat': () => ({ configEpoch: 1, paused: false }),
    'GET /scan/kiosk/live': () => ({ cursor: null, events: [] as unknown[] }),
    'GET /scan/kiosk/roster': async () => ({
      entries: [{ h: await rosterHash(CODE), status: 'active', state: null }],
      cursor: null,
      asOf: T0,
      validUntil: T0 + 3_600_000,
      sig: 's',
    }),
    'POST /scan/kiosk/batch': (b) => {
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
    scannerId: 'sc1',
    offlineStores: stores,
    camera: () => 'available',
    battery: async () => undefined,
  });
  return { server, controller };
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
    // A refused row stays local (it is dropped, never uploaded): nothing is queued as listed.
    expect((await stores.queue.all()).filter((r) => r.door !== 'refused')).toHaveLength(0);
    k.controller.dispatch({ type: 'net', online: true });
    expect(k.server.called('POST', '/scan/kiosk/batch')).toHaveLength(0);
  });
});
