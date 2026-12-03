import type { ListWindow } from '../../connectors/types.ts';
import { envString } from '../../platform/env.ts';
import { ConflictError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ConnectionRow } from './repo.ts';

const ADMIN_BUCKET_MS = 30_000;

/** `ADMIN_SYNC_BUCKET_MS` shortens the window for e2e runs; unset or invalid keeps 30 s. */
export function adminBucketMs(env: object): number {
  const n = Number(envString(env, 'ADMIN_SYNC_BUCKET_MS'));
  return Number.isInteger(n) && n >= 100 ? n : ADMIN_BUCKET_MS;
}

/** Same-bucket requests for the same org and generation share an instance. */
export async function adminInstanceId(
  conn: Pick<ConnectionRow, 'id' | 'orgId' | 'generation'>,
  now: number,
  bucketMs: number,
  /** Names what the run is for (an applied file): its own requests never share an instance with others. */
  purpose?: string,
): Promise<string> {
  const scope = await sha256Hex(
    JSON.stringify([conn.orgId, conn.id, conn.generation, ...(purpose ? [purpose] : [])]),
  );
  return `sync-${scope.slice(0, 32)}-admin-${Math.floor(now / bucketMs)}`;
}

/**
 * A backfill's instance id: the window is part of the scope, and the time makes each run its own. The id
 * minus its last segment names the window, so a repeat of the same window while it runs finds it.
 */
export async function backfillInstanceId(
  conn: Pick<ConnectionRow, 'id' | 'orgId' | 'generation'>,
  now: number,
  window: ListWindow,
): Promise<string> {
  const scope = await sha256Hex(
    JSON.stringify([conn.orgId, conn.id, conn.generation, 'backfill', window.since, window.until]),
  );
  return `sync-${scope.slice(0, 32)}-backfill-${now}`;
}

export const windowOf = (id: string): string => id.slice(0, id.lastIndexOf('-') + 1);
export const isBackfillId = (id: string): boolean => id.includes('-backfill-');

/** One open run per connection, and a backfill is never joined: only its own window again returns it. */
export function runningError(): ConflictError {
  return new ConflictError(
    'A sync is running. Try again when it finishes.',
    'CONNECTION_SYNC_RUNNING',
  );
}
