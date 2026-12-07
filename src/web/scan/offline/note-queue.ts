/**
 * Person notes written offline. They go up through `POST /scan/notes/sync`, oldest first; a saved
 * or dropped item leaves the queue, a limited one waits for `retryAfterMs` and is the only one
 * sent again. Notes aimed at a pass are kept on the device; one aimed at a code stays in memory
 * (the code is plain text on the wire and is not stored unsealed).
 */

import type { z } from 'zod';
import {
  NOTE_SYNC_MAX,
  type PassNoteSyncItem,
  type PassNoteSyncRequestSchema,
  type PassNoteSyncResult,
} from '../../../shared/contracts/scan-history.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { KeyValue } from './wipe.ts';

const KEY = 'notes';

export interface NoteQueueRow {
  item: PassNoteSyncItem;
  /** Not sent before this time: the server said the rate limit ran out. */
  notBefore: number;
  /** The staff member who wrote it; the server attributes a note to whoever syncs it. */
  staffId?: string | null;
}

export interface NoteQueueDeps {
  /** The meta collection: one entry holds the pass-targeted rows. */
  store: KeyValue;
  api: { syncNotes(body: z.infer<typeof PassNoteSyncRequestSchema>): Promise<PassNoteSyncResult> };
  clock: Pick<ClockPort, 'now'>;
  ids: { id(): string };
  /** The signed-in staff member now; a note goes up only under its own author. */
  staffId?(): string | null;
  /** A note the server turned away, by its code. */
  dropped?(code: string): void;
}

export function createNoteQueue(d: NoteQueueDeps) {
  let memory: NoteQueueRow[] = [];
  let flushing: Promise<void> | null = null;
  let lock: Promise<unknown> = Promise.resolve();
  /** Storage reads and writes run one at a time, so a flush never overwrites a new note. */
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = lock.then(fn, fn);
    lock = next.catch(() => undefined);
    return next;
  };
  const author = () => d.staffId?.() ?? null;

  const kept = async (): Promise<NoteQueueRow[]> =>
    ((await d.store.get(KEY)) as NoteQueueRow[] | undefined) ?? [];
  const saveKept = (rows: NoteQueueRow[]) => d.store.set(KEY, rows);

  async function all(): Promise<NoteQueueRow[]> {
    return [...(await kept()), ...memory].sort((a, b) => a.item.clientTs - b.item.clientTs);
  }

  async function run(): Promise<void> {
    const now = d.clock.now();
    const me = author();
    const due = (await serial(all))
      .filter((r) => (r.staffId ?? null) === me && r.notBefore <= now)
      .slice(0, NOTE_SYNC_MAX);
    if (due.length === 0) return;
    let result: PassNoteSyncResult;
    try {
      result = await d.api.syncNotes({ items: due.map((r) => r.item) });
    } catch (error) {
      // Offline or refused as a whole: everything stays for the next flush.
      void error;
      return;
    }
    const answers = new Map(result.items.map((a) => [a.idempotencyKey, a]));
    for (const a of result.items) if (a.status === 'dropped') d.dropped?.(a.code);
    // Re-read: notes added during the request stay; only the answered ones go.
    await serial(async () => {
      const rows = (await all()).flatMap((r) => {
        const a = answers.get(r.item.idempotencyKey);
        if (!a) return [r];
        if (a.status !== 'limited') return [];
        return [{ ...r, notBefore: now + (result.retryAfterMs ?? 1000) }];
      });
      memory = rows.filter((r) => 'code' in r.item.target);
      await saveKept(rows.filter((r) => 'passId' in r.item.target));
    });
  }

  return {
    /** Queues one note under the current author; the queue sends it on the next flush. Returns its idempotency key. */
    add(target: PassNoteSyncItem['target'], body: string): Promise<string> {
      const row: NoteQueueRow = {
        item: { target, body, idempotencyKey: d.ids.id(), clientTs: d.clock.now() },
        notBefore: 0,
        staffId: author(),
      };
      return serial(async () => {
        // A code note stays in memory until N1c adds a sealed target to the notes sync.
        if ('passId' in target) await saveKept([...(await kept()), row]);
        else memory.push(row);
        return row.item.idempotencyKey;
      });
    },
    async pending(): Promise<number> {
      return (await serial(all)).length;
    },
    /** Sign-out: nothing written on this device stays for the next person. */
    clear(): Promise<void> {
      return serial(async () => {
        memory = [];
        await saveKept([]);
      });
    },
    /** Sends what is due. One flush at a time; a second call joins the first. */
    flush(): Promise<void> {
      if (!flushing) {
        flushing = run().finally(() => {
          flushing = null;
        });
      }
      return flushing;
    },
  };
}
