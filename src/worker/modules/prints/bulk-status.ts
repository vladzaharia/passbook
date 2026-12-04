import type { Mode } from '../../../shared/contracts/common.ts';
import type { BulkPrintStatus, PrintFace } from '../../../shared/contracts/prints.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { StoredPart } from './bulk-parts.ts';
import { bulkKey } from './pdf-store.ts';

/** A job belongs to the user or the key that started it. */
export function bulkPrincipalOf(auth: AuthContext): string {
  if (auth.kind === 'session') return auth.userId;
  if (auth.kind === 'api_key') return `key:${auth.keyId}`;
  throw new ForbiddenError();
}

/** A pending job older than this has lost its message (the queue gave up): report it failed. */
const PENDING_LIMIT_MS = 30 * 60_000;
/** A bulk PDF and its status are served for this long, then gone (the sweep deletes them too). */
export const BULK_TTL_MS = 24 * 3_600_000;

/** What R2 holds for a job: the public status plus who asked and which passes it holds. */
export interface StoredBulkStatus extends Omit<BulkPrintStatus, 'parts'> {
  at: number;
  userId: string;
  mode: Mode;
  passIds: string[];
  /** The faces asked for, so a retry draws the same parts. */
  face?: PrintFace;
  /** The PDFs once the job is ready. */
  parts?: StoredPart[];
}

/** The record for the user who started the job (any user's, for `seeAll`), in its org and mode; null when missing, expired or not theirs. */
export async function readOwnBulk(
  bucket: R2Bucket,
  who: { orgId: string; userId: string; mode: Mode; seeAll?: boolean },
  jobId: string,
  now: number,
): Promise<StoredBulkStatus | null> {
  const object = await bucket.get(bulkKey(who.orgId, jobId));
  if (!object) return null;
  const s = (await object.json()) as StoredBulkStatus;
  return (s.userId !== who.userId && !who.seeAll) || s.mode !== who.mode || now - s.at > BULK_TTL_MS
    ? null
    : s;
}

/** The caller's view of a job; null when it is missing, expired or not theirs (user, org, mode). */
export async function readBulkStatus(
  bucket: R2Bucket,
  who: { orgId: string; userId: string; mode: Mode; seeAll?: boolean },
  jobId: string,
  now: number,
): Promise<BulkPrintStatus | null> {
  const s = await readOwnBulk(bucket, who, jobId, now);
  if (!s) return null;
  const lost = s.state === 'pending' && now - s.at > PENDING_LIMIT_MS;
  const { state, count, skipped, engine, lossy } = s;
  const parts = (s.parts ?? []).map(({ perTicket: _, ...part }) => part);
  return {
    state: lost ? 'failed' : state,
    count,
    skipped,
    lossy,
    parts,
    ...(engine ? { engine } : {}),
  };
}

/** The stored record, for the job that owns it. */
export async function readStoredBulk(
  bucket: R2Bucket,
  orgId: string,
  jobId: string,
): Promise<StoredBulkStatus | null> {
  const object = await bucket.get(bulkKey(orgId, jobId));
  return object ? ((await object.json()) as StoredBulkStatus) : null;
}

export async function writeBulkStatus(
  bucket: R2Bucket,
  orgId: string,
  jobId: string,
  status: StoredBulkStatus,
): Promise<void> {
  await bucket.put(bulkKey(orgId, jobId), JSON.stringify(status), {
    httpMetadata: { contentType: 'application/json' },
  });
}
