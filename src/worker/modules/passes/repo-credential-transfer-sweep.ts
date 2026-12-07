import { all, first } from '../../platform/db.ts';
import { writeSystemValue } from '../settings/repo.ts';

// The resume sweeps of credential transfers and waiting holders: a bounded cursor over pending transfers.

export type TransferSweepKind = 'pending' | 'attach';
export interface TransferSweepCursor {
  after: string | null;
  upper: string | null;
}
export async function transferResumeCursor(
  db: D1Database,
  kind: TransferSweepKind,
): Promise<TransferSweepCursor> {
  const row = await first<{ value: string }>(
    db,
    `SELECT value FROM settings WHERE scope = 'system' AND key = ?`,
    [`pass.credentialTransferCursor.${kind}`],
  );
  try {
    const value: unknown = row ? JSON.parse(row.value) : null;
    if (
      value &&
      typeof value === 'object' &&
      'after' in value &&
      'upper' in value &&
      typeof value.after === 'string' &&
      typeof value.upper === 'string'
    )
      return { after: value.after, upper: value.upper };
  } catch {
    /* A malformed cursor starts a new bounded cycle. */
  }
  return { after: null, upper: null };
}
export async function saveTransferResumeCursor(
  db: D1Database,
  cursor: TransferSweepCursor,
  now: number,
  kind: TransferSweepKind,
): Promise<void> {
  await writeSystemValue(db, `pass.credentialTransferCursor.${kind}`, cursor, now);
}
/** Freeze a cycle's high-water mark, so a continuous stream of newer IDs cannot starve retries. */
export async function transferSweepUpper(db: D1Database): Promise<string | null> {
  const row = await first<{ id: string | null }>(
    db,
    "SELECT MAX(id) AS id FROM pass_credential_transfers WHERE state = 'pending'",
  );
  return row?.id ?? null;
}
export function listPendingCredentialTransfers(
  db: D1Database,
  cursor: TransferSweepCursor,
  limit: number,
) {
  return all<{ id: string }>(
    db,
    `SELECT id FROM pass_credential_transfers
    WHERE state = 'pending' ${cursor.after === null ? '' : 'AND id > ?'} AND id <= ? ORDER BY id LIMIT ?`,
    [...(cursor.after === null ? [] : [cursor.after]), cursor.upper, limit],
  );
}
