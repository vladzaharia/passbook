import { describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { ScanRosterSchema } from '../../../shared/contracts/scan-session.ts';
import { DEMO_PRINT_CODE, encodePrintCode } from '../../../shared/print-code.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { ScanOutcome } from '../machine/types.ts';
import { createOfflineController, type OfflineEmit } from './controller.ts';
import { decide } from './decide.ts';
import { rosterHash } from './hash.ts';
import {
  createMemoryQueueStore,
  createQueueStore,
  pendingOf,
  type QueueRow,
  type StoredRow,
} from './queue-store.ts';
import { createRosterStore, type RosterEntry, type RosterMeta } from './roster.ts';
import type { Sealer } from './seal.ts';
import { syncQueue } from './sync.ts';
import { createMemoryKeyValue } from './wipe.ts';

const NOW = 1_800_000_000_000;
const LIVE = {
  asOf: NOW - 60_000,
  validUntil: NOW + 86_400_000,
  sig: 'sig',
  fullAt: NOW - 60_000,
  scopeKey: 'S:1',
};

const DAY_OF = (t: number) => new Date(t).toISOString().slice(0, 10);
const base = {
  unverified: false,
  listAt: NOW - 60_000,
  counts: null,
  now: NOW,
  method: 'camera',
} as const;

describe('decide', () => {
  it('queues a listed, active pass that is not in', () => {
    const d = decide({ ...base, mode: 'list', entry: { status: 'active', state: null } });
    expect(d).toMatchObject({
      door: 'listed',
      markIn: true,
      outcome: { kind: 'queued', reason: 'saved_offline' },
    });
  });

  it('answers a pass already in as a heads-up and records the repeat', () => {
    const d = decide({ ...base, mode: 'list', entry: { status: 'active', state: 'in' } });
    expect(d).toMatchObject({
      door: 'refused',
      outcome: { kind: 'heads_up', reason: 'already_done' },
    });
  });

  it('refuses voided, removed and unlisted codes, and records each', () => {
    const reasons = (entry: RosterEntry | null) =>
      decide({ ...base, mode: 'list', entry }).outcome.reason;
    expect(reasons({ status: 'voided', state: null })).toBe('voided');
    expect(reasons({ status: 'removed', state: null })).toBe('removed');
    expect(reasons(null)).toBe('not_listed');
    expect(decide({ ...base, mode: 'list', entry: null }).door).toBe('refused');
  });

  it('refuses a kind the entry refuses, and fails closed on a set it cannot read', () => {
    const go = (refuse: unknown, method: 'camera' | 'manual' | 'nfc' = 'manual') =>
      decide({ ...base, method, mode: 'list', entry: { status: 'active', state: null, refuse } });
    expect(go(['typed'])).toMatchObject({
      door: 'refused',
      outcome: { kind: 'refused', reason: 'code_not_accepted' },
    });
    expect(go(['typed'], 'camera').door).toBe('listed');
    expect(go(['print'], 'camera').door).toBe('refused');
    expect(go(['secure-nfc'], 'nfc').door).toBe('refused');
    expect(go([]).door).toBe('listed');
    expect(go(undefined).door).toBe('listed');
    for (const bad of ['typed', ['typed', 'fax'], {}, null, 7])
      expect(go(bad).door).toBe('refused');
  });

  it('says No connection, and queues nothing, with no list or an expired one', () => {
    const d = decide({ ...base, mode: 'list', entry: null, listAt: null });
    expect(d).toMatchObject({ door: null, outcome: { kind: 'system', reason: 'network' } });
  });

  it('Staff decide asks first, then queues an unverified entry', () => {
    const ask = decide({ ...base, mode: 'decide', entry: null });
    expect(ask).toMatchObject({
      door: null,
      outcome: { kind: 'heads_up', reason: 'offline_decide' },
    });
    expect(ask.outcome.action?.label).toBe('Let in');
    const yes = decide({ ...base, mode: 'decide', entry: null, unverified: true });
    expect(yes).toMatchObject({ door: 'unverified', outcome: { kind: 'queued' } });
  });
});

describe('roster store', () => {
  const page = (
    entries: { h: string; status: 'active' | 'voided'; state: 'in' | null }[],
    over = {},
  ) => ({
    entries,
    cursor: null,
    asOf: NOW,
    validUntil: NOW + 86_400_000,
    sig: 'sig',
    ...over,
  });

  it('replaces the list on a full download, and tops it up on a delta', async () => {
    const rows = createMemoryKeyValue<RosterEntry>();
    const meta = createMemoryKeyValue<RosterMeta>();
    const store = createRosterStore(rows, meta);
    const api = {
      roster: vi.fn(async (_cursor?: string, _since?: number) =>
        page([{ h: 'a', status: 'active', state: null }]),
      ),
    };
    await store.refresh(api, NOW, 'S:1', DAY_OF);
    expect(await store.find(['a'])).toEqual({ status: 'active', state: null });
    expect(api.roster).toHaveBeenLastCalledWith(undefined, undefined);

    api.roster.mockResolvedValueOnce(page([{ h: 'b', status: 'voided', state: null }]));
    await store.refresh(api, NOW + 60_000, 'S:1', DAY_OF);
    expect(api.roster.mock.calls.at(-1)?.[1]).toBeGreaterThan(0);
    expect(await store.find(['a'])).not.toBeNull();
    expect(await store.find(['b'])).toEqual({ status: 'voided', state: null });
  });

  it('keeps an entry refuse set as sent', async () => {
    const rows = createMemoryKeyValue<RosterEntry>();
    const store = createRosterStore(rows, createMemoryKeyValue<RosterMeta>());
    const api = {
      roster: async () => ({
        ...page([{ h: 'a', status: 'active', state: null }]),
        entries: [{ h: 'a', status: 'active' as const, state: null, refuse: ['typed' as const] }],
      }),
    };
    await store.refresh(api, NOW, 'S:1', DAY_OF);
    expect(await store.find(['a'])).toEqual({ status: 'active', state: null, refuse: ['typed'] });
  });

  it('deletes a hash a delta marks gone, and stores none it never held', async () => {
    const rows = createMemoryKeyValue<RosterEntry>();
    const store = createRosterStore(rows, createMemoryKeyValue<RosterMeta>());
    const api = {
      roster: vi.fn(async (_cursor?: string, _since?: number) =>
        page([{ h: 'a', status: 'active', state: null }]),
      ),
    };
    await store.refresh(api, NOW, 'S:1', DAY_OF);
    api.roster.mockResolvedValueOnce(
      page([
        { h: 'a', status: 'voided', state: null, gone: true },
        { h: 'c', status: 'voided', state: null, gone: true },
      ] as never),
    );
    await store.refresh(api, NOW + 60_000, 'S:1', DAY_OF);
    expect(await store.find(['a'])).toBeNull();
    expect(await store.find(['c'])).toBeNull();
  });

  it('keeps the old list when a download fails part way', async () => {
    const rows = createMemoryKeyValue<RosterEntry>();
    const store = createRosterStore(rows, createMemoryKeyValue<RosterMeta>());
    await store.refresh(
      { roster: async () => page([{ h: 'a', status: 'active', state: null }]) },
      NOW,
      'S:1',
      DAY_OF,
    );
    const broken = vi
      .fn()
      .mockResolvedValueOnce(page([{ h: 'z', status: 'active', state: null }], { cursor: 'next' }))
      .mockRejectedValueOnce(new Error('offline'));
    await expect(
      store.refresh({ roster: broken }, NOW + 11 * 60_000, 'S:1', DAY_OF),
    ).rejects.toThrow('offline');
    expect(await store.find(['a'])).not.toBeNull();
    expect(await store.find(['z'])).toBeNull();
  });
});

const row = (key: string, clientTs: number, door: QueueRow['door'] = 'listed'): QueueRow => ({
  key,
  scannerId: 's1',
  code: `code-${key}`,
  method: 'camera',
  clientTs,
  door,
});

describe('queue and sync', () => {
  it('lists oldest first, and counts saved check-ins, not recorded refusals', async () => {
    const queue = createMemoryQueueStore();
    await queue.add(row('b', 20));
    await queue.add(row('a', 10));
    await queue.add(row('r', 5, 'refused'));
    const all = await queue.all();
    expect(all.map((r) => r.key)).toEqual(['r', 'a', 'b']);
    expect(pendingOf(all)).toEqual({ pending: 2, oldestAt: 10 });
  });

  it('sends in batches of 50, echoes the roster window and clears only answered keys', async () => {
    const queue = createMemoryQueueStore();
    for (let i = 0; i < 120; i++) await queue.add(row(`k${String(i).padStart(3, '0')}`, i));
    const sent: string[][] = [];
    const api = {
      batch: vi.fn(async (body: { items: { idempotencyKey: string }[]; roster?: unknown }) => {
        sent.push(body.items.map((i) => i.idempotencyKey));
        // The server answers all but one key and flags one conflict.
        const answered = body.items.filter((i) => i.idempotencyKey !== 'k060');
        return {
          items: answered.map((i) => ({
            idempotencyKey: i.idempotencyKey,
            outcome: {} as never,
            conflict: i.idempotencyKey === 'k001',
          })),
        };
      }),
    };
    const result = await syncQueue(api, queue, LIVE);
    expect(sent.map((s) => s.length)).toEqual([50, 50, 20]);
    expect(api.batch.mock.calls[0]?.[0].roster).toEqual({
      asOf: LIVE.asOf,
      validUntil: LIVE.validUntil,
      sig: 'sig',
    });
    expect(result).toEqual({ done: 119, conflicts: 1 });
    expect((await queue.all()).map((r) => r.key)).toEqual(['k060']);
  });

  it('sends the staff id a row kept, and none when it has none', async () => {
    const queue = createMemoryQueueStore();
    await queue.add({ ...row('with', 1), staffId: 'st1' });
    await queue.add(row('without', 2));
    const api = {
      batch: vi.fn(async (body: { items: { idempotencyKey: string }[] }) => ({
        items: body.items.map((i) => ({
          idempotencyKey: i.idempotencyKey,
          outcome: {} as never,
          conflict: false,
        })),
      })),
    };
    await syncQueue(api, queue, LIVE);
    const items = api.batch.mock.calls[0]?.[0].items as { idempotencyKey: string }[];
    expect(items.find((i) => i.idempotencyKey === 'with')).toMatchObject({ staffId: 'st1' });
    expect(items.find((i) => i.idempotencyKey === 'without')).not.toHaveProperty('staffId');
  });

  it('a failed request leaves its rows for the next pass', async () => {
    const queue = createMemoryQueueStore();
    await queue.add(row('a', 1));
    const api = { batch: vi.fn().mockRejectedValue(new Error('no network')) };
    await expect(syncQueue(api, queue, null)).rejects.toThrow();
    expect(await queue.all()).toHaveLength(1);
  });
});

function harness(
  mode: 'list' | 'decide',
  rosterEntries: z.input<typeof ScanRosterSchema>['entries'],
) {
  const queueKv = createMemoryKeyValue<StoredRow>();
  const rosterKv = createMemoryKeyValue<RosterEntry>();
  const metaKv = createMemoryKeyValue<unknown>();
  let clockNow = NOW;
  const timers: (() => void)[] = [];
  const clock: ClockPort = {
    now: () => clockNow,
    setTimeout: (fn) => timers.push(fn),
    clearTimeout: () => undefined,
  };
  const outcomes: [string, ScanOutcome][] = [];
  const queues: { pending: number; conflicts: number }[] = [];
  const emit: OfflineEmit = {
    outcome: (k, o) => outcomes.push([k, o]),
    queue: (q) => queues.push(q),
    status: () => undefined,
  };
  let online = false;
  let scope = 'S:1';
  const api = {
    roster: vi.fn(async () =>
      ScanRosterSchema.parse({
        entries: rosterEntries,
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
  const make = (staffId?: () => string | null, sealer?: Sealer | null) =>
    createOfflineController({
      ...(staffId ? { staffId } : {}),
      mode,
      scannerId: 's1',
      api,
      queue:
        sealer === undefined ? createMemoryQueueStore(queueKv) : createQueueStore(queueKv, sealer),
      roster: createRosterStore(rosterKv, metaKv as never),
      meta: metaKv as never,
      clock,
      online: () => online,
      scope: () => scope,
      timeZone: () => 'UTC',
      counts: () => null,
      emit,
    });
  return {
    make,
    api,
    outcomes,
    queues,
    queueKv,
    rosterKv,
    metaKv,
    setOnline: (v: boolean) => (online = v),
    setScope: (v: string) => (scope = v),
    setNow: (v: number) => (clockNow = v),
  };
}

const input = (code: string, method = 'camera') =>
  ({ id: 'i', at: NOW, sig: `c:${code}`, method, code }) as never;

describe('controller', () => {
  it('shows a network outcome and queues nothing when the door has no seal key', async () => {
    const h = await rosterHash('TICKET-0001');
    const t = harness('list', [{ h, status: 'active', state: null }]);
    const c = t.make(undefined, null);
    t.setOnline(true);
    await c.start();
    t.setOnline(false);
    await c.decide('k1', input('TICKET-0001'), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'system', reason: 'network' });
    expect(await createMemoryQueueStore(t.queueKv).all()).toEqual([]);
    const roster = createRosterStore(t.rosterKv, t.metaKv as never);
    expect((await roster.find([h]))?.state).toBeNull();
  });

  it('decides a listed code offline, queues it, and survives a reload', async () => {
    const h = await rosterHash('TICKET-0001');
    const t = harness('list', [{ h, status: 'active', state: null }]);
    const first = t.make();
    t.setOnline(true);
    await first.start();
    t.setOnline(false);
    await first.decide('k1', input('TICKET-0001'), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'queued' });
    // The same code again is a repeat, not a second entry.
    await first.decide('k2', input('TICKET-0001'), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'heads_up', reason: 'already_done' });
    first.dispose();

    const reloaded = t.make();
    await reloaded.start();
    expect(t.queues.at(-1)?.pending).toBe(1);
    expect([...(await createMemoryQueueStore(t.queueKv).all())].map((r) => r.door)).toEqual([
      'listed',
      'refused',
    ]);
  });

  it('keeps the staff signed in on the queued read, and none when nobody is', async () => {
    const h = await rosterHash('TICKET-0003');
    const t = harness('list', [{ h, status: 'active', state: null }]);
    const c = t.make(() => 'st1');
    t.setOnline(true);
    await c.start();
    t.setOnline(false);
    await c.decide('k1', input('TICKET-0003'), false);
    expect((await createMemoryQueueStore(t.queueKv).all())[0]).toMatchObject({
      staffId: 'st1',
    });
    const h2 = await rosterHash('TICKET-0004');
    const u = harness('list', [{ h: h2, status: 'active', state: null }]);
    const d = u.make(() => null);
    u.setOnline(true);
    await d.start();
    u.setOnline(false);
    await d.decide('k1', input('TICKET-0004'), false);
    expect((await createMemoryQueueStore(u.queueKv).all())[0]).not.toHaveProperty('staffId');
  });

  it('syncs the queue when the connection returns and counts conflicts', async () => {
    const h = await rosterHash('TICKET-0002');
    const t = harness('list', [{ h, status: 'active', state: null }]);
    const c = t.make();
    t.setOnline(true);
    await c.start();
    t.setOnline(false);
    await c.decide('k1', input('TICKET-0002'), false);
    t.api.batch.mockImplementationOnce(async (body) => ({
      items: body.items.map((i) => ({
        idempotencyKey: i.idempotencyKey,
        outcome: {} as never,
        conflict: true,
      })),
    }));
    t.setOnline(true);
    c.kick();
    await vi.waitFor(() => expect(t.queues.at(-1)).toMatchObject({ pending: 0, conflicts: 1 }));
  });

  it('with no list yet, a read says No connection and queues nothing', async () => {
    const t = harness('list', []);
    const c = t.make();
    await c.decide('k1', input('X'), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'system', reason: 'network' });
    expect(await createMemoryQueueStore(t.queueKv).all()).toEqual([]);
  });

  it('a read with no code, or a Staff decide without the tap, is never queued unverified', async () => {
    const t = harness('decide', []);
    const c = t.make();
    await c.decide('k1', input('X'), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'heads_up', reason: 'offline_decide' });
    await c.decide(
      'k2',
      { id: 'i', at: NOW, sig: 'p:1', method: 'manual', passId: 'p1' } as never,
      true,
    );
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'system', reason: 'network' });
    expect(await createMemoryQueueStore(t.queueKv).all()).toEqual([]);
    await c.decide('k3', input('X'), true);
    expect((await createMemoryQueueStore(t.queueKv).all()).map((r) => r.door)).toEqual([
      'unverified',
    ]);
  });

  it('sends the queue before it fetches a new list: the server dates reads no earlier than the last list', async () => {
    const h = await rosterHash('TICKET-0005');
    const t = harness('list', [{ h, status: 'active', state: null }]);
    const c = t.make();
    t.setOnline(true);
    await c.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    t.setOnline(false);
    await c.decide('k1', input('TICKET-0005'), false);
    t.api.roster.mockClear();
    t.setOnline(true);
    // A new scope makes the list stale: the next cycle both sends and refreshes.
    t.setScope('S:3');
    c.rescope();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(t.api.batch).toHaveBeenCalled();
    expect(t.api.batch.mock.invocationCallOrder[0]).toBeLessThan(
      t.api.roster.mock.invocationCallOrder[0] ?? Infinity,
    );
    c.dispose();
  });

  it('syncNow sends the queue and waits for it; an empty queue or no link returns at once', async () => {
    const h = await rosterHash('TICKET-0006');
    const t = harness('list', [{ h, status: 'active', state: null }]);
    const c = t.make();
    t.setOnline(true);
    await c.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await c.syncNow();
    expect(t.api.batch).not.toHaveBeenCalled();
    t.setOnline(false);
    await c.decide('k1', input('TICKET-0006'), false);
    await c.syncNow();
    expect(t.api.batch).not.toHaveBeenCalled();
    t.setOnline(true);
    await c.syncNow();
    expect(t.api.batch).toHaveBeenCalledOnce();
    c.dispose();
  });

  it('a list cut for another session or config is stale at once', async () => {
    const h = await rosterHash('TICKET-0003');
    const t = harness('list', [{ h, status: 'active', state: null }]);
    const c = t.make();
    t.setOnline(true);
    await c.start();
    // The first cycle sends the queue, then fetches the list: let it finish before the scope changes.
    await new Promise((resolve) => setTimeout(resolve, 0));
    t.setScope('S:2');
    await c.decide('k1', input('TICKET-0003'), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'system', reason: 'network' });
    expect(await createMemoryQueueStore(t.queueKv).all()).toEqual([]);
  });

  it('a daily check-in marked yesterday no longer holds today', async () => {
    const h = await rosterHash('TICKET-0004');
    const t = harness('list', [{ h, status: 'active', state: null, day: true } as never]);
    const c = t.make();
    t.setOnline(true);
    await c.start();
    t.setOnline(false);
    await c.decide('k1', input('TICKET-0004'), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'queued' });
    await c.decide('k2', input('TICKET-0004'), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ reason: 'already_done' });
    t.setNow(NOW + 23 * 3_600_000);
    await c.decide('k3', input('TICKET-0004'), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'queued' });
  });
});

describe('prints offline', () => {
  const PRINT = DEMO_PRINT_CODE;

  it('admits a pass once across its phone code and its paper code', async () => {
    const phone = await rosterHash('PHONECODE');
    const paper = await rosterHash(PRINT);
    const t = harness('list', [
      { h: phone, status: 'active', state: null, g: '1' },
      { h: paper, status: 'active', state: null, g: '1' },
    ]);
    const c = t.make();
    t.setOnline(true);
    await c.start();
    t.setOnline(false);
    await c.decide('k1', input('PHONECODE'), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'queued' });
    await c.decide('k2', input(PRINT), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'heads_up', reason: 'already_done' });
  });

  it('matches a print code typed with spaces and lower case', async () => {
    const paper = await rosterHash(PRINT);
    const t = harness('list', [{ h: paper, status: 'active', state: null }]);
    const c = t.make();
    t.setOnline(true);
    await c.start();
    t.setOnline(false);
    const typed = `${PRINT.slice(0, 5)} ${PRINT.slice(5).toLowerCase()}`;
    await c.decide('k1', input(typed), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'queued' });
  });

  it('refuses a mistyped paper code, typed by hand, without a roster lookup', async () => {
    const paper = await rosterHash(PRINT);
    const t = harness('list', [{ h: paper, status: 'active', state: null }]);
    const c = t.make();
    t.setOnline(true);
    await c.start();
    t.setOnline(false);
    const typo = `${PRINT.slice(0, 31)}${PRINT.endsWith('2') ? '3' : '2'}`;
    await c.decide('k1', input(typo, 'manual'), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'refused', reason: 'not_found' });
  });

  it('a scanned 32-character non-print barcode still reaches the roster', async () => {
    const barcode = 'd41d8cd98f00b204e9800998ecf8427e';
    const h = await rosterHash(barcode);
    const t = harness('list', [{ h, status: 'active', state: null }]);
    const c = t.make();
    t.setOnline(true);
    await c.start();
    t.setOnline(false);
    await c.decide('k1', input(barcode), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'queued' });
  });

  it('a scanned mistyped print code goes to staff in decide mode, not refused', async () => {
    const t = harness('decide', []);
    const c = t.make();
    t.setOnline(true);
    await c.start();
    t.setOnline(false);
    const typo = `${PRINT.slice(0, 31)}${PRINT.endsWith('2') ? '3' : '2'}`;
    await c.decide('k1', input(typo), false);
    expect(t.outcomes.at(-1)?.[1]).not.toMatchObject({ kind: 'refused', reason: 'not_found' });
  });

  it('a delta after a reprint replaces the siblings of the phone entry', async () => {
    const phone = await rosterHash('PHONECODE');
    const oldPaper = await rosterHash(PRINT);
    const newPrint = encodePrintCode(new Uint8Array(32).fill(7));
    const newPaper = await rosterHash(newPrint);
    const store = createRosterStore(
      createMemoryKeyValue<RosterEntry>(),
      createMemoryKeyValue<RosterMeta>(),
    );
    const api = (entries: z.input<typeof ScanRosterSchema>['entries']) => ({
      roster: async () =>
        ScanRosterSchema.parse({
          entries,
          cursor: null,
          asOf: NOW,
          validUntil: NOW + 1e6,
          sig: 's',
        }),
    });
    await store.refresh(
      api([
        { h: phone, status: 'active', state: null, g: '1' },
        { h: oldPaper, status: 'active', state: null, g: '1' },
      ]),
      NOW,
      'S:1',
      DAY_OF,
    );
    await store.refresh(
      api([
        { h: phone, status: 'active', state: null, g: '1' },
        { h: newPaper, status: 'active', state: null, g: '1' },
        { h: oldPaper, status: 'voided', state: null },
      ]),
      NOW + 1000,
      'S:1',
      DAY_OF,
    );
    expect((await store.find([phone]))?.sib).toEqual([newPaper]);
    expect((await store.find([oldPaper]))?.sib).toBeUndefined();
    await store.markIn(phone, '2026-01-01');
    expect((await store.find([newPaper]))?.state).toBe('in');
    expect((await store.find([oldPaper]))?.state).toBeNull();
  });

  it('a daily pass admits again through its sibling on the next venue day', async () => {
    const phone = await rosterHash('PHONECODE');
    const paper = await rosterHash(PRINT);
    const t = harness('list', [
      { h: phone, status: 'active', state: null, day: true, g: '1' },
      { h: paper, status: 'active', state: null, day: true, g: '1' },
    ]);
    const c = t.make();
    t.setOnline(true);
    await c.start();
    t.setOnline(false);
    await c.decide('k1', input('PHONECODE'), false);
    await c.decide('k2', input(PRINT), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ reason: 'already_done' });
    t.setNow(NOW + 17 * 3_600_000);
    await c.decide('k3', input(PRINT), false);
    expect(t.outcomes.at(-1)?.[1]).toMatchObject({ kind: 'queued' });
  });
});
