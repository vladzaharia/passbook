import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { ScanRosterSchema } from '../../../shared/contracts/scan-session.ts';
import { DEMO_QUAD_CODE, normaliseQuadCode } from '../../../shared/quad-code.ts';
import { createKioskOffline } from '../kiosk/offline.ts';
import { createMemoryKioskStores } from '../kiosk/offline-store.ts';
import type { OfflineLook } from '../machine/identify-state.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { ScanOutcome } from '../machine/types.ts';
import { createOfflineController } from './controller.ts';
import { rosterHash } from './hash.ts';
import { createMemoryQueueStore } from './queue-store.ts';
import {
  createRosterStore,
  importQuadKey,
  QUAD_KEY,
  type QuadPointer,
  quadTag,
  type RosterEntry,
  type RosterMeta,
} from './roster.ts';
import { createMemoryUnsureStore } from './unsure-store.ts';
import { createMemoryKeyValue, wipeLocal } from './wipe.ts';

const NOW = 1_800_000_000_000;
const DAY_OF = (t: number) => new Date(t).toISOString().slice(0, 10);
const QUAD = normaliseQuadCode(DEMO_QUAD_CODE) as string;
const OTHER = 'H6K34V5K';
const WIRE = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)))
  .replace(/\+/g, '-')
  .replace(/\//g, '_')
  .replace(/=+$/, '');

type Entries = z.input<typeof ScanRosterSchema>['entries'];
const page = (entries: Entries, quadKey: string | null = WIRE) =>
  ScanRosterSchema.parse({
    entries,
    cursor: null,
    asOf: NOW,
    validUntil: NOW + 1e6,
    sig: 's',
    ...(quadKey ? { quadKey } : {}),
  });

async function tagFor(quad: string) {
  return quadTag(await importQuadKey(WIRE), quad);
}

function stores() {
  return {
    rows: createMemoryKeyValue<RosterEntry | QuadPointer>(),
    meta: createMemoryKeyValue<RosterMeta>(),
    keys: createMemoryKeyValue<CryptoKey>(),
  };
}

describe('offline QuadCode roster tags', () => {
  it('finds a listed quad, misses an unlisted one, and keeps the key non-extractable', async () => {
    const s = stores();
    const store = createRosterStore(s.rows, s.meta, s.keys);
    const h = await rosterHash('PASS-A');
    const q = await tagFor(QUAD);
    await store.refresh(
      { roster: async () => page([{ h, status: 'active', state: null, q }]) },
      NOW,
      'S:1',
      DAY_OF,
    );
    expect((await store.findQuad(QUAD))?.via).toBe(h);
    expect(await store.findQuad(OTHER)).toBeNull();
    const key = await s.keys.get(QUAD_KEY);
    expect(key?.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', key as CryptoKey)).rejects.toThrow();
  });

  it('finds nothing when the device holds no key', async () => {
    const s = stores();
    const store = createRosterStore(s.rows, s.meta, s.keys);
    const h = await rosterHash('PASS-A');
    await store.refresh(
      {
        roster: async () =>
          page([{ h, status: 'active', state: null, q: await tagFor(QUAD) }], null),
      },
      NOW,
      'S:1',
      DAY_OF,
    );
    expect(await store.findQuad(QUAD)).toBeNull();
  });

  it('is wiped with the local stores on sign-out', async () => {
    // The key shares the scanner's `meta` collection, as the app wires it.
    const rows = createMemoryKeyValue<RosterEntry | QuadPointer>();
    const meta = createMemoryKeyValue<unknown>();
    const store = createRosterStore(rows, meta as never, meta as never);
    const h = await rosterHash('PASS-A');
    await store.refresh(
      { roster: async () => page([{ h, status: 'active', state: null, q: await tagFor(QUAD) }]) },
      NOW,
      'S:1',
      DAY_OF,
    );
    expect((await store.findQuad(QUAD))?.via).toBe(h);
    await wipeLocal({
      unsure: createMemoryUnsureStore(),
      queue: createMemoryKeyValue(),
      roster: rows as never,
      meta,
    });
    expect(await meta.get(QUAD_KEY)).toBeUndefined();
    expect(await store.findQuad(QUAD)).toBeNull();
  });

  it('drops the key when the epoch changes, before the new list arrives', async () => {
    const s = stores();
    const store = createRosterStore(s.rows, s.meta, s.keys);
    const h = await rosterHash('PASS-A');
    const first = {
      roster: async () => page([{ h, status: 'active', state: null, q: await tagFor(QUAD) }]),
    };
    await store.refresh(first, NOW, 'S:1', DAY_OF);
    await expect(
      store.refresh(
        {
          roster: async () => {
            throw new Error('down');
          },
        },
        NOW + 1,
        'S:2',
        DAY_OF,
      ),
    ).rejects.toThrow();
    expect(await s.keys.get(QUAD_KEY)).toBeUndefined();
    expect(await store.findQuad(QUAD)).toBeNull();
  });

  it('a delta removes the pointer of a rotated or retired quad', async () => {
    const s = stores();
    const store = createRosterStore(s.rows, s.meta, s.keys);
    const h = await rosterHash('PASS-A');
    const old = await tagFor(QUAD);
    await store.refresh(
      { roster: async () => page([{ h, status: 'active', state: null, q: old }]) },
      NOW,
      'S:1',
      DAY_OF,
    );
    const next = await tagFor(OTHER);
    await store.refresh(
      { roster: async () => page([{ h, status: 'active', state: null, q: next }]) },
      NOW + 1000,
      'S:1',
      DAY_OF,
    );
    expect(await store.findQuad(QUAD)).toBeNull();
    expect((await store.findQuad(OTHER))?.via).toBe(h);
    await store.refresh(
      { roster: async () => page([{ h, status: 'active', state: null }]) },
      NOW + 2000,
      'S:1',
      DAY_OF,
    );
    expect(await store.findQuad(OTHER)).toBeNull();
  });
});

describe('offline QuadCode tag width and shared tags', () => {
  it('computes a 6-hex tag', async () => {
    expect(await tagFor(QUAD)).toMatch(/^[0-9a-f]{6}$/);
  });

  it('lists a tag shared by several passes without telling them apart', async () => {
    const s = stores();
    const store = createRosterStore(s.rows, s.meta, s.keys);
    const a = await rosterHash('PASS-A');
    const b = await rosterHash('PASS-B');
    const q = await tagFor(QUAD);
    const entries = [
      { h: a, status: 'active' as const, state: 'in' as const, q },
      { h: b, status: 'active' as const, state: null, q },
    ];
    await store.refresh({ roster: async () => page(entries) }, NOW, 'S:1', DAY_OF);
    const found = await store.findQuad(QUAD);
    expect(found?.vias.sort()).toEqual([a, b].sort());
    expect(found?.status).toBe('active');
    expect(found?.state).toBeNull();
    // A delta that drops one leaves the other, now an exact hit.
    await store.refresh(
      { roster: async () => page([{ h: a, status: 'active', state: 'in', gone: true }]) },
      NOW + 1000,
      'S:1',
      DAY_OF,
    );
    const left = await store.findQuad(QUAD);
    expect(left?.vias).toEqual([b]);
  });
});

describe('offline typed QuadCode Let in', () => {
  async function setup(refuse?: unknown) {
    const s = stores();
    const h = await rosterHash('PHONECODE');
    const outcomes: ScanOutcome[] = [];
    const looks: OfflineLook[] = [];
    const clock: ClockPort = {
      now: () => NOW,
      setTimeout: () => 0 as never,
      clearTimeout: () => undefined,
    };
    const roster = createRosterStore(s.rows, s.meta, s.keys);
    const q = await tagFor(QUAD);
    const entries = [
      { h, status: 'active' as const, state: null, q, ...(refuse ? { refuse } : {}) },
    ] as Entries;
    const c = createOfflineController({
      mode: 'list',
      scannerId: 's1',
      api: {
        roster: async () => page(entries),
        batch: async () => ({ items: [] }),
      } as never,
      queue: createMemoryQueueStore(),
      roster,
      meta: createMemoryKeyValue<number>(),
      clock,
      online: () => false,
      scope: () => 'S:1',
      timeZone: () => 'UTC',
      counts: () => null,
      emit: {
        outcome: (_k, o) => outcomes.push(o),
        queue: () => undefined,
        status: () => undefined,
        identify: (_k, l) => looks.push(l),
      },
    });
    await roster.refresh({ roster: async () => page(entries) }, NOW, 'S:1', DAY_OF);
    const typed = (code: string) =>
      ({ id: 'i', at: NOW, sig: `c:${code}`, method: 'manual', code }) as never;
    return { c, outcomes, looks, typed };
  }

  it('lists the pass, then a Let in marks it in so a repeat and a QR read say already in', async () => {
    const { c, outcomes, typed } = await setup();
    await c.decide('k1', typed(DEMO_QUAD_CODE), false);
    expect(outcomes.at(-1)).toMatchObject({ kind: 'heads_up', reason: 'quad_listed' });
    await c.decide('k2', typed(DEMO_QUAD_CODE), true);
    expect(outcomes.at(-1)).toMatchObject({ kind: 'queued' });
    await c.decide('k3', typed(DEMO_QUAD_CODE), false);
    expect(outcomes.at(-1)).toMatchObject({ kind: 'heads_up', reason: 'already_done' });
    await c.decide(
      'k4',
      { id: 'i', at: NOW, sig: 'c:x', method: 'camera', code: 'PHONECODE' } as never,
      false,
    );
    expect(outcomes.at(-1)).toMatchObject({ kind: 'heads_up', reason: 'already_done' });
  });

  it('a door that refuses typed codes refuses the QuadCode, not the pass by its own code', async () => {
    const { c, outcomes, typed } = await setup(['typed']);
    await c.decide('k1', typed(DEMO_QUAD_CODE), false);
    expect(outcomes.at(-1)).toMatchObject({ kind: 'refused', reason: 'code_not_accepted' });
    await c.decide('k2', typed(DEMO_QUAD_CODE), true);
    expect(outcomes.at(-1)).toMatchObject({ kind: 'refused', reason: 'code_not_accepted' });
    await c.decide(
      'k3',
      { id: 'i', at: NOW, sig: 'c:x', method: 'camera', code: 'PHONECODE' } as never,
      false,
    );
    expect(outcomes.at(-1)).not.toMatchObject({ kind: 'refused' });
  });

  it('a Look up finds the pass by its typed QuadCode and not an unlisted one', async () => {
    const { c, looks, typed } = await setup();
    await c.identify('k1', typed(DEMO_QUAD_CODE));
    expect(looks.at(-1)).toMatchObject({ listed: true, status: 'active' });
    await c.identify('k2', typed(OTHER));
    expect(looks.at(-1)).toMatchObject({ listed: false });
  });
});

describe('kiosk boot after a Scanner', () => {
  it('removes the QuadCode key and the q rows before the first sync', async () => {
    const kv = createMemoryKioskStores();
    const meta = kv.meta as unknown as ReturnType<typeof createMemoryKeyValue<unknown>>;
    await meta.set(QUAD_KEY, await importQuadKey(WIRE));
    const tag = await tagFor(QUAD);
    await kv.roster.set('h1', { status: 'active', state: null, q: tag });
    (kv.roster as unknown as ReturnType<typeof createMemoryKeyValue<unknown>>).set(`q:${tag}`, {
      vias: ['h1'],
    });
    const kiosk = createKioskOffline({
      api: {} as never,
      clock: { now: () => NOW, setTimeout: () => 0 as never, clearTimeout: () => undefined },
      scannerId: 'sc1',
      stores: kv,
      online: () => false,
      config: () => null,
      onView: () => undefined,
    } as never);
    await kiosk.reconcile();
    expect(await meta.get(QUAD_KEY)).toBeUndefined();
    expect(
      await (kv.roster as never as { get(k: string): Promise<unknown> }).get(`q:${tag}`),
    ).toBeUndefined();
  });
});
