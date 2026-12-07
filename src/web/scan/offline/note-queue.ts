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
}

export interface NoteQueueDeps {
  /** The meta collection: one entry holds the pass-targeted rows. */
  store: KeyValue;
  api: { syncNotes(body: z.infer<typeof PassNoteSyncRequestSchema>): Promise<PassNoteSyncResult> };
  clock: Pick<ClockPort, 'now'>;
  ids: { id(): string };
  /** A note the server turned away, by its code. */
  dropped?(code: string): void;
}

export function createNoteQueue(d: NoteQueueDeps) {
  const memory: NoteQueueRow[] = [];
  let flushing: Promise<void> | null = null;

  const kept = async (): Promise<NoteQueueRow[]> =>
    ((await d.store.get(KEY)) as NoteQueueRow[] | undefined) ?? [];
  const saveKept = (rows: NoteQueueRow[]) => d.store.set(KEY, rows);

  function pass(rows: readonly NoteQueueRow[]): Promise<void> {
    return saveKept(rows.filter((r) => 'passId' in r.item.target));
  }

  async function all(): Promise<NoteQueueRow[]> {
    return [...(await kept()), ...memory].sort((a, b) => a.item.clientTs - b.item.clientTs);
  }

  async function run(): Promise<void> {
    const now = d.clock.now();
    const rows = await all();
    const due = rows.filter((r) => r.notBefore <= now).slice(0, NOTE_SYNC_MAX);
    if (due.length === 0) return;
    let result: PassNoteSyncResult;
    try {
      result = await d.api.syncNotes({ items: due.map((r) => r.item) });
    } catch (error) {
      // Offline or refused as a whole: everything stays for the next flush.
      void error;
      return;
    }
    const byKey = new Map(due.map((r) => [r.item.idempotencyKey, r]));
    for (const answer of result.items) {
      const row = byKey.get(answer.idempotencyKey);
      if (!row) continue;
      if (answer.status === 'limited') {
        row.notBefore = now + (result.retryAfterMs ?? 1000);
        continue;
      }
      if (answer.status === 'dropped') d.dropped?.(answer.code);
      rows.splice(rows.indexOf(row), 1);
    }
    memory.length = 0;
    memory.push(...rows.filter((r) => 'code' in r.item.target));
    await pass(rows);
  }

  return {
    /** Queues one note; the queue sends it on the next flush. Returns its idempotency key. */
    async add(target: PassNoteSyncItem['target'], body: string): Promise<string> {
      const row: NoteQueueRow = {
        item: { target, body, idempotencyKey: d.ids.id(), clientTs: d.clock.now() },
        notBefore: 0,
      };
      // A code note stays in memory until N1c adds a sealed target to the notes sync.
      if ('passId' in target) await saveKept([...(await kept()), row]);
      else memory.push(row);
      return row.item.idempotencyKey;
    },
    async pending(): Promise<number> {
      return (await all()).length;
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
