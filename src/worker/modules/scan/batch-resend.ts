import type { Db } from '../../platform/db.ts';
import { type ScanRow, scanByKey } from './repo-scans.ts';

/** A sealed read with no `door` is an online read confirmed after a reload: answered only if it landed. */
export const isResent = (item: { sealed?: unknown; door?: unknown }): boolean =>
  item.sealed !== undefined && item.door === undefined;

/** Only a finished claim is confirmed: a pending or failed one would be reopened by `act`. */
export async function finishedRead(
  db: Db,
  actorKey: string,
  item: { idempotencyKey: string },
): Promise<ScanRow | null> {
  const row = await scanByKey(db, actorKey, item.idempotencyKey);
  return row?.state === 'done' ? row : null;
}
