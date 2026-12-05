import { openScanDb } from '../offline/db.ts';
import type { QueueRow } from '../offline/queue-store.ts';
import type { RosterEntry, RosterMeta } from '../offline/roster.ts';
import { createIdbKeyValue, createMemoryKeyValue, type KeyValue } from '../offline/wipe.ts';
import { sealQueue } from './offline-seal.ts';

export interface KioskOfflineStores {
  queue: KeyValue<QueueRow>;
  roster: KeyValue<RosterEntry>;
  meta: KeyValue<RosterMeta>;
  counter: KeyValue<number>;
  /** The scanner and config revision these stores were filled for. */
  scope: KeyValue<string>;
}

/** One store whose database opens on first use; where IndexedDB is unavailable it works from memory. */
function lazy<T>(db: Promise<IDBDatabase | null>, name: 'queue' | 'roster' | 'meta'): KeyValue<T> {
  const memory = createMemoryKeyValue<T>();
  const target = db.then((d) => (d ? createIdbKeyValue<T>(d, name) : memory));
  return {
    set: async (k, v) => (await target).set(k, v),
    setMany: async (e) => (await target).setMany(e),
    remove: async (k) => (await target).remove(k),
    get: async (k) => (await target).get(k),
    all: async () => (await target).all(),
    clear: async () => (await target).clear(),
  };
}

/**
 * The kiosk's offline queue and list, kept in the scanner's own IndexedDB so a reload or a device
 * type switch does not lose a check-in that has not gone up. Rows are hashes, state and scan codes:
 * never a name. The scanner's wipe on unpair clears the same stores.
 */
export function createKioskStores(
  open: () => Promise<IDBDatabase> = openScanDb,
  report?: (code: string, error: unknown) => void,
): KioskOfflineStores {
  const db = open().catch(() => null);
  return {
    // Scan codes are sealed at rest; the key lives in `meta`, so a wipe of it ends them.
    queue: sealQueue(lazy<QueueRow>(db, 'queue'), lazy<CryptoKey>(db, 'meta'), undefined, report),
    roster: lazy<RosterEntry>(db, 'roster'),
    meta: lazy<RosterMeta>(db, 'meta'),
    // The conflict counter shares `meta`, as the scanner's does.
    counter: lazy<number>(db, 'meta'),
    scope: lazy<string>(db, 'meta'),
  };
}

/** In-memory stores, for a kiosk with no persistence (tests, or a browser without IndexedDB). */
export function createMemoryKioskStores(): KioskOfflineStores {
  return {
    queue: createMemoryKeyValue<QueueRow>(),
    roster: createMemoryKeyValue<RosterEntry>(),
    meta: createMemoryKeyValue<RosterMeta>(),
    counter: createMemoryKeyValue<number>(),
    scope: createMemoryKeyValue<string>(),
  };
}
