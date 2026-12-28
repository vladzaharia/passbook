/**
 * Local data goes when the scanner does: on revoke, on unpair, and when the scanner, the mode or
 * the event changes (AC 6.4, SA 2.8).
 */

import type { UnsureStorePort } from '../machine/ports.ts';
import { collection } from './db.ts';
import { blockedHead, blockTag, clearJournal, type JournalHead, tagHeadKey } from './journal.ts';
import type { StoredRow } from './queue-store.ts';
import { forgetShell } from './sw-shell.ts';

/** The v2 stores (queue, roster) and `meta` as plain key-value collections. */
export interface KeyValue<T = unknown> {
  blockTag?(row: StoredRow): Promise<void>;
  clearJournal?(): Promise<void>;
  set(key: string, value: T): Promise<void>;
  setMany(entries: readonly (readonly [string, T])[]): Promise<void>;
  remove(key: string): Promise<void>;
  get(key: string): Promise<T | undefined>;
  all(): Promise<T[]>;
  clear(): Promise<void>;
}

export function createMemoryKeyValue<T = unknown>(): KeyValue<T> {
  const map = new Map<string, T>();
  return {
    set: async (key, value) => void map.set(key, value),
    setMany: async (entries) => {
      for (const [key, value] of entries) map.set(key, value);
    },
    remove: async (key) => void map.delete(key),
    get: async (key) => map.get(key),
    all: async () => [...map.values()],
    clear: async () => map.clear(),
  };
}

/** `queue` and `roster` rows carry their key; `meta` rows are `{ k, v }`. */
export function createIdbKeyValue<T>(
  db: IDBDatabase,
  name: 'queue' | 'roster' | 'meta',
): KeyValue<T> {
  const keyPath = name === 'queue' ? 'key' : name === 'roster' ? 'h' : 'k';
  const rows = collection<Record<string, unknown>>(db, name);
  return {
    ...(name === 'queue'
      ? {
          blockTag: (row: StoredRow) => blockTag(db, row),
          clearJournal: () => clearJournal(db, true),
        }
      : {}),
    set: (key, value) => rows.put({ [keyPath]: key, v: value }),
    setMany: (entries) =>
      rows.putMany(entries.map(([key, value]) => ({ [keyPath]: key, v: value }))),
    remove: (key) => rows.remove(key),
    get: async (key) => ((await rows.get(key)) as { v?: T } | undefined)?.v,
    all: async () => (await rows.all()).map((r) => r.v as T),
    clear: () => (name === 'queue' ? clearJournal(db, false) : rows.clear()),
  };
}

export interface LocalStores {
  journal?: import('./journal.ts').OfflineJournal;
  unsure: UnsureStorePort;
  queue: KeyValue;
  roster: KeyValue;
  meta: KeyValue;
}

async function clearQueue(stores: LocalStores) {
  if (stores.queue.clearJournal) return stores.queue.clearJournal();
  const scope = (await stores.meta.get('scope')) as ScopeRecord | undefined;
  const retained = new Map<string, JournalHead>();
  if (scope) {
    const key = tagHeadKey(scope.scannerId);
    const head = (await stores.meta.get(key)) as JournalHead | undefined;
    if (head) retained.set(key, head);
  }
  for (const row of (await stores.queue.all()) as StoredRow[]) {
    if (!row.tag) continue;
    const key = tagHeadKey(row.scannerId);
    const head = (await stores.meta.get(key)) as JournalHead | undefined;
    retained.set(key, blockedHead(retained.get(key) ?? head, row.tag.generation));
  }
  await stores.queue.clear();
  await stores.meta.clear();
  await stores.meta.setMany([...retained]);
}

export async function wipeLocal(stores: LocalStores): Promise<void> {
  void forgetShell();
  await Promise.all([stores.unsure.clear(), clearQueue(stores), stores.roster.clear()]);
}

export interface ScopeRecord {
  scannerId: string;
  mode: 'live' | 'test';
  eventId: string | null;
}

/** Records the scope on first use; wipes everything when it changed. Returns whether it wiped. */
export async function reconcileScope(stores: LocalStores, scope: ScopeRecord): Promise<boolean> {
  const before = (await stores.meta.get('scope')) as ScopeRecord | undefined;
  const changed =
    before !== undefined &&
    (before.scannerId !== scope.scannerId ||
      before.mode !== scope.mode ||
      before.eventId !== scope.eventId);
  if (changed) await wipeLocal(stores);
  await stores.meta.set('scope', scope);
  return changed;
}

/** Unpair: tell the server (it always answers 204 and clears the cookie), then drop local data. */
export async function unpair(signOut: () => Promise<void>, stores: LocalStores): Promise<void> {
  try {
    await signOut();
  } catch (error) {
    // The credential may already be gone or the network down; the device must still forget.
    void error;
  }
  await wipeLocal(stores);
}
