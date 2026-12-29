/**
 * Uploads the queue, oldest first, 50 a request. A row leaves only when the server answered its key,
 * so a dropped connection or a crashed tab costs nothing: the same keys go up again and replay.
 */
import type { z } from 'zod';
import type {
  ScanBatchRequestSchema,
  ScanBatchResultSchema,
} from '../../../shared/contracts/scan-session.ts';
import type { UnitClose } from '../../../shared/contracts/scan-unit-allocation.ts';
import type { QueueStore } from './queue-store.ts';
import type { RosterMeta } from './roster.ts';

type Request = z.infer<typeof ScanBatchRequestSchema>;
type Result = z.infer<typeof ScanBatchResultSchema>;

export interface BatchApi {
  closeUnit?(body: UnitClose): Promise<{ id: string; spent: boolean; replay: boolean }>;
  batch(body: Request): Promise<Result>;
}

export interface SyncResult {
  /** Rows the server answered. */
  done: number;
  /** Of those, reads the door let in and the server did not. */
  conflicts: number;
}

const BATCH = 50;

/** Sends what is queued. Throws on the first failed request, after clearing the rows already answered. */
export async function syncQueue(
  api: BatchApi,
  queue: QueueStore,
  roster: RosterMeta | null,
  settled?: (id: string) => Promise<void>,
): Promise<SyncResult> {
  const total: SyncResult = { done: 0, conflicts: 0 };
  const saved = await queue.all();
  for (const row of saved) {
    const close = row.unit;
    if (!close || !('frozenAt' in close) || !api.closeUnit || !settled) continue;
    const result = await api.closeUnit(close);
    if (result.id !== close.allocationId || result.spent !== !!close.receipt)
      throw new Error('Unit close mismatch');
    await settled(close.allocationId);
    if (close.receipt) {
      const entry = saved.find((r) => r.key === close.receipt?.operationKey);
      if (
        entry?.unit &&
        !('frozenAt' in entry.unit) &&
        entry.unit.signature === close.receipt.signature
      )
        await queue.remove(entry.key);
    }
    await queue.remove(row.key);
    total.done++;
  }
  const rows = saved.filter((row) => !row.unit);
  let tagsWaiting = false;
  for (let at = 0; at < rows.length; ) {
    const group = rows[at]?.tag?.stamp;
    let end = at + 1;
    while (end < rows.length && end - at < BATCH && rows[end]?.tag?.stamp.sig === group?.sig) end++;
    const chunk = rows.slice(at, end);
    const stamp = group ?? roster;
    at = end;
    if (group && tagsWaiting) continue;
    const result = await api.batch({
      items: chunk.map((r) => ({
        idempotencyKey: r.key,
        ...(r.tag
          ? {
              code: `t:${r.tag.recordId}`,
              tag: { sealed: r.tag.sealed, entryHash: r.tag.entryHash },
            }
          : r.sealed
            ? { sealed: r.sealed }
            : { code: r.code as string }),
        method: r.method,
        clientTs: r.clientTs,
        door: r.door,
        ...(r.staffId ? { staffId: r.staffId } : {}),
        ...(r.origin ? { origin: r.origin } : {}),
      })),
      ...(stamp
        ? { roster: { asOf: stamp.asOf, validUntil: stamp.validUntil, sig: stamp.sig } }
        : {}),
    });
    const answered = new Map(result.items.map((i) => [i.idempotencyKey, i]));
    let incomplete = false;
    for (const row of chunk) {
      const item = answered.get(row.key);
      if (
        !item ||
        (row.tag &&
          (!item.tag ||
            item.tag.disposition === 'gap' ||
            (item.tag.disposition === 'verified' && item.tag.sequence !== row.tag.sequence)))
      ) {
        incomplete = true;
        continue;
      }
      if (
        row.tag &&
        (item.tag?.disposition === 'disputed' ||
          (item.tag?.disposition === 'rejected' && item.tag.sequence === null))
      ) {
        if (!queue.blockTag) throw new Error('Offline tag journal unavailable');
        await queue.blockTag(row);
      } else await queue.remove(row.key);
      total.done++;
      if (item.conflict || (row.tag && item.tag?.disposition !== 'verified')) total.conflicts++;
    }
    if (incomplete && group) tagsWaiting = true;
  }
  return total;
}
