import { describe, expect, it, vi } from 'vitest';
import { ScanRosterSchema } from '../../../shared/contracts/scan-session.ts';
import type { OfflineLook } from '../machine/identify-state.ts';
import type { ClockPort } from '../machine/ports.ts';
import { createOfflineController } from './controller.ts';
import { rosterHash } from './hash.ts';
import { createMemoryQueueStore, type StoredRow } from './queue-store.ts';
import { createRosterStore, type RosterEntry } from './roster.ts';
import { syncQueue } from './sync.ts';
import { createMemoryKeyValue } from './wipe.ts';

const NOW = 1_800_000_000_000;
const input = (code: string, method = 'camera') =>
  ({ id: 'i', at: NOW, sig: `c:${code}`, method, code }) as never;

async function setup() {
  const h = await rosterHash('TICKET-0001');
  const queueKv = createMemoryKeyValue<StoredRow>();
  const rosterKv = createMemoryKeyValue<RosterEntry>();
  const metaKv = createMemoryKeyValue<unknown>();
  const looks: [string, OfflineLook][] = [];
  const clock: ClockPort = { now: () => NOW, setTimeout: () => 0, clearTimeout: () => undefined };
  const api = {
    roster: vi.fn(async () =>
      ScanRosterSchema.parse({
        entries: [{ h, status: 'active', state: null }],
        cursor: null,
        asOf: NOW - 1000,
        validUntil: NOW + 86_400_000,
        sig: 'sig',
      }),
    ),
    batch: vi.fn(async (body: { items: { idempotencyKey: string }[] }) => ({
      items: body.items.map((i) => ({
        idempotencyKey: i.idempotencyKey,
        outcome: {} as never,
        conflict: false,
      })),
    })),
  };
  let online = true;
  const c = createOfflineController({
    mode: 'list',
    scannerId: 's1',
    api,
    queue: createMemoryQueueStore(queueKv),
    roster: createRosterStore(rosterKv, metaKv as never),
    meta: metaKv as never,
    clock,
    online: () => online,
    scope: () => 'S:1',
    timeZone: () => 'UTC',
    counts: () => null,
    emit: {
      outcome: () => undefined,
      queue: () => undefined,
      status: () => undefined,
      identify: (k, l) => looks.push([k, l]),
    },
  });
  await c.start();
  online = false;
  return { c, looks, queueKv, api };
}

describe('offline Look up', () => {
  it('answers from the list with status only', async () => {
    const t = await setup();
    await t.c.identify('k1', input('TICKET-0001'));
    expect(t.looks[0]?.[1]).toEqual({
      listed: true,
      status: 'active',
      state: null,
      listAt: NOW - 1000,
    });
    await t.c.identify('k2', input('NOBODY'));
    expect(t.looks[1]?.[1]).toMatchObject({ listed: false, status: null });
    expect(await createMemoryQueueStore(t.queueKv).all()).toEqual([]);
  });

  it('a bad typed code is not listed, without a list read', async () => {
    const t = await setup();
    await t.c.identify('k1', input('XXXX', 'manual'));
    expect(t.looks[0]?.[1].listed).toBe(false);
  });

  it('Check in now offline queues the read with its origin, and sync sends it', async () => {
    const t = await setup();
    await t.c.decide('k1', input('TICKET-0001'), false, 'identify');
    const rows = await createMemoryQueueStore(t.queueKv).all();
    expect(rows[0]).toMatchObject({ origin: 'identify', door: 'listed' });
    await syncQueue(t.api, createMemoryQueueStore(t.queueKv), null);
    const sent = t.api.batch.mock.calls[0]?.[0] as unknown as { items: { origin?: string }[] };
    const item = sent.items[0];
    expect(item?.origin).toBe('identify');
  });
});
