import { describe, expect, it } from 'vitest';
import vector from '../../../shared/scan-offline-seal-vector.json';
import { createRunner } from '../machine/commands.ts';
import { FIXTURE_NOW } from '../machine/fixture-data.test-support.ts';
import { fixtureState } from '../machine/fixtures.test-support.ts';
import type { UnsureRow } from '../machine/ports.ts';
import { fakeClock, fakeDeps, flush } from '../machine/store.test-support.ts';
import { collection } from './db.ts';
import { rosterHash } from './hash.ts';
import { createQueueStore, QueueRefusedError, type StoredRow } from './queue-store.ts';
import { deriveSealKey, fromB64, openSealer, type Sealed, toB64 } from './seal.ts';
import { createIdbUnsureStore, hydrateUnsure } from './unsure-store.ts';
import { createIdbKeyValue } from './wipe.ts';

const session = { offlineSeal: { kid: vector.kid, spki: vector.spki } };
const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** What the server's `openSealed` does with a sealed item, with the vector's server key. */
async function serverOpens(sealed: Sealed, aad: string): Promise<string> {
  const priv = await crypto.subtle.importKey(
    'jwk',
    vector.serverPrivateJwk as JsonWebKey,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );
  const pub = await crypto.subtle.importKey(
    'raw',
    fromB64(sealed.epk) as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: encoder.encode(`scan-offline-seal.v1|${sealed.kid}`),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: fromB64(sealed.iv) as BufferSource,
      additionalData: encoder.encode(aad),
    },
    key,
    fromB64(sealed.ct) as BufferSource,
  );
  return decoder.decode(plain);
}

/** An IndexedDB twin: object stores as maps, requests that settle on a microtask. */
function fakeDb() {
  const stores = new Map<string, Map<string, unknown>>();
  const keyPath: Record<string, string> = { unsure: 'key', queue: 'key' };
  const req = <T>(run: () => T): IDBRequest<T> => {
    const r = {} as IDBRequest<T>;
    queueMicrotask(() => {
      (r as { result: T }).result = run();
      (r.onsuccess as ((e: Event) => void) | null)?.({} as Event);
    });
    return r;
  };
  const db = {
    transaction: (name: string) => {
      const m = stores.get(name) ?? new Map<string, unknown>();
      stores.set(name, m);
      return {
        objectStore: () => ({
          put: (v: Record<string, unknown>) =>
            req(() => void m.set(v[keyPath[name] ?? 'key'] as string, v)),
          getAll: () => req(() => [...m.values()]),
          delete: (k: string) => req(() => void m.delete(k)),
          clear: () => req(() => m.clear()),
        }),
      };
    },
  } as unknown as IDBDatabase;
  return { db, dump: () => JSON.stringify([...stores].map(([k, m]) => [k, [...m.values()]])) };
}

describe('the offline seal', () => {
  it('derives the vector ciphertext from the vector ephemeral key', async () => {
    const priv = await crypto.subtle.importKey(
      'jwk',
      vector.ephemeralPrivateJwk as JsonWebKey,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits'],
    );
    const key = await deriveSealKey(priv, vector.spki, vector.kid);
    const ct = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: fromB64(vector.iv) as BufferSource,
        additionalData: encoder.encode(vector.aad),
      },
      key,
      encoder.encode(vector.code),
    );
    expect(toB64(ct)).toBe(vector.ct);
  });

  it('seals so the server key opens it, and only under the same AAD', async () => {
    const sealer = await openSealer(session);
    const sealed = await sealer?.seal(vector.code, vector.aad);
    expect(sealed?.kid).toBe(vector.kid);
    expect(JSON.stringify(sealed)).not.toContain(vector.code);
    expect(await serverOpens(sealed as Sealed, vector.aad)).toBe(vector.code);
    await expect(serverOpens(sealed as Sealed, `other|${vector.idempotencyKey}`)).rejects.toThrow();
  });

  it('is null without a seal key', async () => {
    expect(await openSealer({})).toBeNull();
  });
});

describe('the stores hold no plaintext code', () => {
  const row = {
    key: vector.idempotencyKey,
    scannerId: vector.scannerId,
    code: vector.code,
    method: 'camera' as const,
    clientTs: 100,
    door: 'listed' as const,
  };

  it('a queued row is sealed, keeps the tail, and opens with the server key', async () => {
    const { db, dump } = fakeDb();
    const queue = createQueueStore(
      createIdbKeyValue<StoredRow>(db, 'queue'),
      await openSealer(session),
    );
    await queue.add(row);
    const [stored] = await queue.all();
    expect(stored?.code).toBeUndefined();
    expect(stored?.tail).toBe('6789'.toUpperCase());
    expect(dump()).not.toContain(vector.code);
    expect(await serverOpens(stored?.sealed as Sealed, vector.aad)).toBe(vector.code);
  });

  it('keeps no tail of a short code', async () => {
    const { db } = fakeDb();
    const queue = createQueueStore(
      createIdbKeyValue<StoredRow>(db, 'queue'),
      await openSealer(session),
    );
    await queue.add({ ...row, code: 'AB12CD34' });
    expect((await queue.all())[0]?.tail).toBe('');
  });

  it('drops a plaintext unsure or queue row from an older build when read', async () => {
    const { db } = fakeDb();
    const unsure = createIdbUnsureStore(db, null);
    const old: UnsureRow = {
      entry: {
        key: 'old',
        sig: `c:${vector.code}`,
        draft: { actionId: 'auto', amount: null },
        at: FIXTURE_NOW,
        state: 'retrying',
      },
      scannerId: vector.scannerId,
      input: { method: 'camera' },
    };
    await collection<unknown>(db, 'unsure').put({
      ...old,
      key: 'old',
      input: { code: vector.code, method: 'camera' },
    });
    expect(await hydrateUnsure(unsure, vector.scannerId, FIXTURE_NOW + 1)).toEqual([]);
    expect(await unsure.all()).toEqual([]);
    const kv = createIdbKeyValue<StoredRow>(db, 'queue');
    await kv.set('q', { ...row, key: 'q', tail: '6789', code: vector.code } as StoredRow);
    expect(await createQueueStore(kv, null).all()).toEqual([]);
    expect(await kv.all()).toEqual([]);
  });

  it('refuses to queue with no seal key', async () => {
    const { db, dump } = fakeDb();
    const queue = createQueueStore(createIdbKeyValue<StoredRow>(db, 'queue'), null);
    await expect(queue.add(row)).rejects.toBeInstanceOf(QueueRefusedError);
    expect(await queue.all()).toEqual([]);
    expect(dump()).not.toContain(vector.code);
  });

  it('an unsure row is stored sealed, and read back without a code', async () => {
    const { db, dump } = fakeDb();
    const store = createIdbUnsureStore(db, await openSealer(session));
    const unsure: UnsureRow = {
      entry: {
        key: vector.idempotencyKey,
        sig: `c:${vector.code}`,
        draft: { actionId: 'auto', amount: null },
        at: FIXTURE_NOW,
        state: 'retrying',
      },
      scannerId: vector.scannerId,
      input: { code: vector.code, method: 'camera' },
    };
    await store.put(unsure);
    const [back] = await store.all();
    expect(back?.input.code).toBeUndefined();
    expect(await serverOpens(back?.sealed as Sealed, vector.aad)).toBe(vector.code);
    expect(back?.entry.sig).toBe(`h:${await rosterHash(vector.code)}`);
    expect(dump()).not.toContain(vector.code);
  });

  it('an unsure row with a code is not persisted when there is no seal key', async () => {
    const { db, dump } = fakeDb();
    const store = createIdbUnsureStore(db, null);
    await store.put({
      entry: {
        key: 'k',
        sig: `c:${vector.code}`,
        draft: { actionId: 'auto', amount: null },
        at: FIXTURE_NOW,
        state: 'retrying',
      },
      scannerId: vector.scannerId,
      input: { code: vector.code, method: 'camera' },
    });
    expect(await store.all()).toEqual([]);
    expect(dump()).not.toContain(vector.code);
  });

  it('a sweep of every store after both paths finds no raw code', async () => {
    const { db, dump } = fakeDb();
    const sealer = await openSealer(session);
    const queue = createQueueStore(createIdbKeyValue<StoredRow>(db, 'queue'), sealer);
    const unsure = createIdbUnsureStore(db, sealer);
    await queue.add(row);
    await unsure.put({
      entry: {
        key: 'k2',
        sig: `c:${vector.code}`,
        draft: { actionId: 'auto', amount: null },
        at: FIXTURE_NOW,
        state: 'retrying',
      },
      scannerId: vector.scannerId,
      input: { code: vector.code, method: 'camera' },
    });
    const all = dump();
    expect(all).toContain('ct');
    expect(all).not.toContain(vector.code);
    expect(all).not.toContain(vector.code.toLowerCase());
  });

  it('a runner that keeps a timed-out read leaves no raw code on disk', async () => {
    const { db, dump } = fakeDb();
    const clock = fakeClock();
    const { deps } = fakeDeps(clock);
    const sealed = createIdbUnsureStore(db, await openSealer(session));
    const writes: Promise<unknown>[] = [];
    const unsure = {
      ...sealed,
      put: (row: Parameters<typeof sealed.put>[0]) => {
        const done = sealed.put(row);
        writes.push(done);
        return done;
      },
    };
    const state = fixtureState({ online: true });
    const host = { state: () => state, dispatch: () => undefined, beat: () => undefined };
    const runner = createRunner({ ...deps, unsure }, host);
    const draft = { actionId: 'auto', amount: null };
    runner.bodies.set('k3', {
      wire: { code: vector.code, method: 'camera' },
      draft,
      direction: 'out',
    });
    const entry = {
      key: 'k3',
      sig: `c:${vector.code}`,
      draft,
      at: clock.now(),
      state: 'retrying' as const,
    };
    runner.run([{ c: 'unsure.keep', entry }]);
    await flush();
    await Promise.all(writes);
    expect(dump()).toContain('ct');
    expect(dump()).not.toContain(vector.code);
  });

  it('a long code gets a roster-hash token and a short one gets none', async () => {
    const { db } = fakeDb();
    const store = createIdbUnsureStore(db, await openSealer(session));
    const base = {
      draft: { actionId: 'auto', amount: null },
      at: FIXTURE_NOW,
      state: 'retrying' as const,
    };
    const put = (key: string, code: string) =>
      store.put({
        entry: { ...base, key, sig: `c:${code}` },
        scannerId: vector.scannerId,
        input: { code, method: 'camera' },
      });
    await put('long', 'ABCDEFGHIJKL');
    await put('short', 'ABCDEFGHIJK');
    const rows = await store.all();
    expect(rows.find((r) => r.entry.key === 'long')?.entry.sig).toBe(
      `h:${await rosterHash('ABCDEFGHIJKL')}`,
    );
    expect(rows.find((r) => r.entry.key === 'short')?.entry.sig).toBe('s:short');
  });

  it('writes only the listed entry fields', async () => {
    const { db } = fakeDb();
    const store = createIdbUnsureStore(db, null);
    const entry = {
      key: 'x',
      sig: 's:x',
      draft: { actionId: 'auto', amount: null },
      at: FIXTURE_NOW,
      state: 'retrying' as const,
      extra: 'no',
    };
    await store.put({ entry, scannerId: vector.scannerId, input: { method: 'camera' } });
    expect(Object.keys((await store.all())[0]?.entry ?? {}).sort()).toEqual([
      'at',
      'draft',
      'key',
      'sig',
      'state',
    ]);
  });
});
