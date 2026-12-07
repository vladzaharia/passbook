/**
 * Persisted "not confirmed yet" scans (AC 6.4). A row holds the action and the code sealed to the server: no holder data, no plaintext code.
 * Rows survive a reload for the shift; another scanner's rows never load.
 */

import type { UnsureRow, UnsureStorePort } from '../machine/ports.ts';
import type { Unsure } from '../machine/types.ts';
import { SCAN_TIMING } from '../timing.ts';
import { collection } from './db.ts';
import { rosterHash } from './hash.ts';
import type { Sealer } from './seal.ts';

/** The `sig` prefix of a sealed row on disk: the code's roster hash, never the code. */
export const HASHED = 'h:';

/** How long a row stays: the shift. */
export const SHIFT_MS = 12 * 60 * 60 * 1000;

export function createMemoryUnsureStore(): UnsureStorePort {
  const rows = new Map<string, UnsureRow>();
  return {
    put: async (row) => void rows.set(row.entry.key, row),
    remove: async (key) => void rows.delete(key),
    all: async () => [...rows.values()],
    clear: async () => rows.clear(),
  };
}

/**
 * Rows reach disk with the code sealed (D13-04). With no sealer a row that has a code is not persisted:
 * the retry loop still holds the plaintext in memory. A row read back has `sealed` and no code.
 */
/** The fields of an entry that reach disk, listed so a field added to `Unsure` is not persisted by default. */
const entryOf = (e: Unsure, sig = e.sig): Unsure => ({
  key: e.key,
  sig,
  ...(e.passId === undefined ? {} : { passId: e.passId }),
  draft: e.draft,
  at: e.at,
  state: e.state,
});

/** Only a long code gets a token: a short one is guessable from its hash, so it gives up key reuse. */
const tokenOf = async (code: string, key: string) =>
  code.trim().length >= 12 ? `${HASHED}${await rosterHash(code)}` : `s:${key}`;

export function createIdbUnsureStore(db: IDBDatabase, sealer: Sealer | null): UnsureStorePort {
  const rows = collection<UnsureRow & { key: string }>(db, 'unsure');
  return {
    put: async (row) => {
      const { code, ...input } = row.input;
      const keep = {
        entry: entryOf(row.entry),
        scannerId: row.scannerId,
        ...(row.direction ? { direction: row.direction } : {}),
        ...(row.origin ? { origin: row.origin } : {}),
        ...(row.sealed ? { sealed: row.sealed } : {}),
        key: row.entry.key,
      };
      if (code === undefined) return rows.put({ ...keep, input: row.input });
      if (!sealer) return;
      const sealed = await sealer.seal(code, `${row.scannerId}|${row.entry.key}`);
      // `sig` is `c:<code>` for a typed read: a sealed row keeps a roster hash (long codes only), which a rescan after a reload matches.
      const entry = entryOf(row.entry, await tokenOf(code, row.entry.key));
      await rows.put({ ...keep, entry, input, sealed });
    },
    remove: (key) => rows.remove(key),
    all: async () => (await rows.all()).map(({ key: _key, ...row }) => row),
    clear: () => rows.clear(),
  };
}

/**
 * The entries to start the machine with. Rows past the shift and rows of another scanner are
 * deleted; a row past the retry window comes back `expired`, so the recent list can say so.
 */
export async function hydrateUnsure(
  store: UnsureStorePort,
  scannerId: string,
  now: number,
): Promise<Unsure[]> {
  let rows: UnsureRow[];
  try {
    rows = await store.all();
  } catch {
    // Storage blocked or broken: the retry loop still works from memory.
    return [];
  }
  const keep: Unsure[] = [];
  for (const row of rows) {
    const stale = now - row.entry.at > SHIFT_MS;
    // A row from a build that kept the code in the clear is dropped, never resent.
    if (stale || row.scannerId !== scannerId || (row.input.code !== undefined && !row.sealed)) {
      await store.remove(row.entry.key).catch(() => undefined);
      continue;
    }
    const expired = now - row.entry.at >= SCAN_TIMING.UNSURE_RETRY_WINDOW;
    keep.push(expired ? { ...row.entry, state: 'expired' } : row.entry);
  }
  return keep;
}
