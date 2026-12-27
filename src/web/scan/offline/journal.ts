import type { StoredRow } from './queue-store.ts';

export interface JournalHead {
  generation: number;
  sequence: number;
  floor: number;
}
export interface JournalChange {
  namespace: string;
  previous: JournalHead | null;
  next: JournalHead;
  row: StoredRow;
  marker: string;
  usableUntil: number;
  now: number;
  downloadId?: string;
  unitId?: string;
}
export type JournalResult = 'saved' | 'repeat' | 'stale';
export interface OfflineJournal {
  prune?(now: number): Promise<void>;
  read(namespace: string): Promise<JournalHead | null>;
  commit(change: JournalChange): Promise<JournalResult>;
}

const headKey = (name: string) => `journal:${name}`;
// Read only the active pin inside a write transaction, never clone the entire roster per tap.
export const PIN_KEY = 'credential:anchor';
export const UNIT_KEY = 'unit:active';

export function activeMarker(c: JournalChange, marker?: { id?: string }) {
  if (c.unitId !== undefined || c.namespace.startsWith('unit:'))
    return (
      !!c.unitId &&
      c.downloadId === undefined &&
      marker?.id === c.unitId &&
      c.namespace.endsWith(`:${c.unitId}`)
    );
  return c.downloadId === undefined || (!!c.downloadId && marker?.id === c.downloadId);
}
const seenKey = (name: string, marker: string) => `seen:${name}:${marker}`;

export function validateHead(current: JournalHead | null, c: JournalChange) {
  const { previous, next, now } = c;
  return (
    Number.isSafeInteger(now) &&
    Number.isSafeInteger(next.generation) &&
    next.generation >= 0 &&
    Number.isSafeInteger(next.sequence) &&
    next.sequence >= 1 &&
    next.floor === now &&
    c.usableUntil > now &&
    c.row.clientTs === now &&
    !c.row.code &&
    current?.generation === previous?.generation &&
    current?.sequence === previous?.sequence &&
    current?.floor === previous?.floor &&
    (!current || (current.floor <= now && current.generation <= next.generation)) &&
    next.sequence === (current?.generation === next.generation ? current.sequence + 1 : 1)
  );
}

/** The queue and its sequence advance together. Completion, not request success, authorizes the display. */
export function createJournal(db: IDBDatabase): OfflineJournal {
  return {
    prune: (now) => pruneJournal(db, now),
    read: (namespace) =>
      new Promise((resolve, reject) => {
        const r = db.transaction('meta').objectStore('meta').get(headKey(namespace));
        r.onsuccess = () => resolve(r.result?.v ?? null);
        r.onerror = () => reject(r.error ?? new Error('Journal unavailable'));
      }),
    commit: (c) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(['meta', 'queue'], 'readwrite', { durability: 'strict' });
        const meta = tx.objectStore('meta');
        const queue = tx.objectStore('queue');
        const head = headKey(c.namespace);
        const marker = seenKey(c.namespace, c.marker);
        const current = meta.get(head);
        const seen = meta.get(marker);
        const download = meta.get(c.unitId === undefined ? PIN_KEY : UNIT_KEY);
        let result: JournalResult = 'stale';
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error ?? new Error('Journal write aborted'));
        download.onsuccess = () => {
          if (!activeMarker(c, download.result?.v)) return;
          if (!validateHead(current.result?.v ?? null, c)) return;
          if (seen.result?.v > c.now) {
            result = 'repeat';
            return;
          }
          try {
            queue.add({ key: c.row.key, v: c.row });
            meta.put({ k: head, v: c.next });
            meta.put({ k: marker, v: c.usableUntil });
            result = 'saved';
          } catch (error) {
            tx.abort();
            reject(error);
          }
        };
      }),
  };
}

/** Only expired duplicate markers are pruned. Queued receipts are retained until acknowledged. */
export async function pruneJournal(db: IDBDatabase, now: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite');
    const req = tx.objectStore('meta').openCursor(IDBKeyRange.bound('seen:', 'seen:\uffff'));
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Journal cleanup aborted'));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      if (cursor.value.v <= now) cursor.delete();
      cursor.continue();
    };
  });
}
