import { describe, expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/errors.ts';
import { rosterHash } from '../offline/hash.ts';
import type { QueueRow } from '../offline/queue-store.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import { createKioskController } from './controller.ts';
import { CONFIG } from './fixtures.test-support.ts';
import { createKioskOffline } from './offline.ts';
import { sealQueue } from './offline-seal.ts';
import { createMemoryKioskStores } from './offline-store.ts';
import { fakeClock, fakeKioskServer } from './test-kit.ts';

const T0 = 5_000_000;
const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ROW_ID = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4b01';
const base = { scannerId: 'sc1', method: 'camera', clientTs: T0, door: 'unverified' } as const;

describe('a queued read with no code', () => {
  it('is dropped from the queue, reported, and never sent', async () => {
    const stores = createMemoryKioskStores();
    const report = vi.fn();
    const batch = vi.fn(async () => ({ items: [] }));
    const offline = createKioskOffline({
      api: { roster: vi.fn(), batch } as never,
      clock: fakeClock(T0),
      scannerId: 'sc1',
      stores,
      online: () => true,
      config: () => CONFIG,
      onView: () => undefined,
      onList: () => undefined,
      report,
    });
    await stores.queue.set(ROW_ID, { ...base, key: ROW_ID } as unknown as QueueRow);
    await offline.syncNow();
    expect(await stores.queue.all()).toHaveLength(0);
    expect(batch).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith('kiosk.queue_codeless_dropped', null);
    offline.dispose();
  });
});

describe('a malformed sealed row', () => {
  it('is deleted and reported', async () => {
    const raw = createMemoryKeyValue<QueueRow>();
    const report = vi.fn();
    const q = sealQueue(raw, createMemoryKeyValue<CryptoKey>(), globalThis.crypto.subtle, report);
    await raw.set('m', { ...base, key: 'm', code: 's1:nodot' });
    expect(await q.all()).toEqual([]);
    expect(await raw.all()).toHaveLength(0);
    expect(report).toHaveBeenCalledWith('kiosk.queue_row_malformed', null);
  });
});

function boot(stores: ReturnType<typeof createMemoryKioskStores>, batchUp: boolean) {
  const clock = fakeClock(T0);
  let revoked = false;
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
    scannerId: 'sc1',
    offlineStores: stores,
    camera: () => 'available',
    battery: async () => undefined,
  });
  return { controller, clock, server };
}

describe('staff exit', () => {
  const row = { ...base, key: ROW_ID, code: CODE, door: 'listed' as const };

  it('counts what could not be sent, then wipes and logs the count', async () => {
    const stores = createMemoryKioskStores();
    const k = boot(stores, false);
    await k.controller.start();
    await vi.waitFor(async () => expect((await stores.roster.all()).length).toBeGreaterThan(0));
    await stores.queue.set(ROW_ID, row);
    expect(await k.controller.staff.unsent()).toBe(1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await k.controller.staff.exit('123456');
    expect(warn).toHaveBeenCalledWith('kiosk.exit_unsent_dropped', { count: 1 });
    expect(await stores.queue.all()).toHaveLength(0);
    warn.mockRestore();
    k.controller.stop();
  });

  it('has nothing unsent and logs nothing when the queue is empty', async () => {
    const stores = createMemoryKioskStores();
    const k = boot(stores, true);
    await k.controller.start();
    await vi.waitFor(async () => expect((await stores.roster.all()).length).toBeGreaterThan(0));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await k.controller.staff.unsent()).toBe(0);
    await k.controller.staff.exit('123456');
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    k.controller.stop();
  });
});
