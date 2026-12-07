import type { z } from 'zod';
import type {
  ScanTagJob,
  TagJobAnyErrorCodeSchema,
} from '../../../shared/contracts/nfc-tag-jobs.ts';
import type { TagHoldFailureSchema } from '../../../shared/contracts/nfc-tag-writes.ts';
import type { FailInfo } from '../machine/ports.ts';
import type { ItemSession, TagJobApi } from './api.ts';

export type ErrorCode = z.infer<typeof TagJobAnyErrorCodeSchema>;
/** The device's own code: the server counted differently from the device after a `written`. */
export const COUNT_MISMATCH = 'TAG_JOB_COUNT_MISMATCH';
/** A hold the shell refused (`tagHoldFailed`): a device-side check, not a job code. */
export type HoldCode = z.infer<typeof TagHoldFailureSchema>;
export type RunnerCode = ErrorCode | HoldCode | typeof COUNT_MISMATCH;

export type Phase =
  | 'idle'
  | 'fetching'
  /** The job is known and the scan loop is busy: waiting for idle or a take-over. */
  | 'ringing'
  | 'waitingTag'
  | 'holding'
  | 'done'
  | 'failed'
  | 'cancelled';

export interface RunnerState {
  phase: Phase;
  job: ScanTagJob | null;
  /** The loop stayed busy for `WAIT_IDLE_MS`: the Console now offers "Take over now". */
  waitedLong: boolean;
  /** Why `failed` or `cancelled`: a job code, or null for `moved` and plain ends. */
  code: RunnerCode | null;
  reason: 'moved' | 'failed' | null;
  /** Try again on this tag is allowed. */
  canRetry: boolean;
  /** A spares job can go on with another tag. */
  canNext: boolean;
  /** Who ended it, once `cancelled`; `timeout` is the 120 s window with no tag. */
  endedBy: 'console' | 'device' | 'system' | 'timeout' | null;
  /** A cancel or an end arrived mid-write: it applies once this tag is finished. */
  ending: boolean;
  /** The last read of `current` that failed, for the machine's own mapping. */
  fail: FailInfo | null;
}

export const INITIAL: RunnerState = {
  phase: 'idle',
  job: null,
  waitedLong: false,
  code: null,
  reason: null,
  canRetry: false,
  canNext: false,
  endedBy: null,
  ending: false,
  fail: null,
};

/**
 * What `perform` reports for one tag attempt. `tag` is an opaque key of the tag, for the local 3-starts
 * count. `session` names the open item (the id of the start response) so the runner can abort it
 * on the right route; a result that carries one is never dropped.
 *
 * `APDU_REFUSED` (a reader refusing a relayed command) is not a job code: report it as
 * `TAG_PROGRAM_RELAY`.
 */
export type PerformResult =
  | { type: 'written'; tag?: string }
  | { type: 'tagLost'; tag?: string; session?: ItemSession; responses?: string[] }
  /** The shell would not act on the hold: not a lost tag. Ends as `failed`, "Couldn't check this write". */
  | { type: 'refused'; code: HoldCode; tag?: string; session?: ItemSession }
  | { type: 'failed'; code: ErrorCode; tag?: string; session?: ItemSession; responses?: string[] }
  /** The person cancelled at the device mid-item. */
  | { type: 'cancelled'; tag?: string; session?: ItemSession; responses?: string[] }
  /** The item's own window ran out. */
  | { type: 'timeout'; tag?: string; session?: ItemSession; responses?: string[] }
  | { type: 'unavailable' };

export interface PerformContext {
  /** Aborts the wait for a tag. After `onHolding` it fires only through `stopRun`, so the item can stop reading back. */
  signal: AbortSignal;
  api: TagJobApi;
  /**
   * A fresh idempotency key. One key covers one start of one tag: reuse it on every resend of that start
   * (`startTagJobItem` itself resends once on a network failure, never on an HTTP error; that response has `resent: true` and may lack `previousPasswords`, which the server gives only on a hold's first start. A `perform` that needs them aborts the item and starts again with a fresh idem; the runner adds nothing), and take a new one only for the next start.
   */
  id(): string;
  /** The tag is held and the write has begun. */
  onHolding(): void;
}
/** The seam NX10c' fills: wait for a tag, start, write, verify, complete. Never throws for an expected refusal. */
export type Perform = (job: ScanTagJob, ctx: PerformContext) => Promise<PerformResult>;
export const notAvailable: Perform = async () => ({ type: 'unavailable' });

export const WAIT_IDLE_MS = 60_000;
export const POLL_MS = 5000;
/** After the server's `expiresAt` a late expiry is read once more, not in a loop. */
export const EXPIRY_GRACE_MS = 1000;

export interface RunnerDeps {
  api: TagJobApi;
  perform?: Perform;
  toFail(error: unknown): FailInfo;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  id(): string;
  now(): number;
}

export type TagJobNudge =
  | { kind: 'tagJob'; id: string; takeOver: boolean }
  | { kind: 'tagJobCancelled'; id: string };

/** The job is over on the server: read it and close the card; Try again would only fail. */
const JOB_OVER = new Set<string>(['TAG_JOB_ENDED', 'TAG_JOB_REVOKED']);
/** A retry is refused for this reason; the server's verdict beats the local count. */
const NO_RETRY = new Set<string>([
  'TAG_JOB_TAG_RETRIES',
  'TAG_ALREADY_ASSIGNED',
  'TAG_PASSWORD_LOCKED',
  // A key job: the server's verdict on the tag or the device, the same on every try.
  'TAG_NOT_BLANK',
  'TAG_KNOWN',
  'TAG_KEY_CAP_REACHED',
  'TAG_KEY_LIVE_ONLY',
  'TAG_DEVICE_CANNOT_KEY',
  'TAG_KEYSET_REQUIRED',
  'TAG_JOB_MISMATCH',
]);
/** Refused for every tag on this device or job: "Next tag" would only fail again. */
const NO_NEXT = new Set<string>([
  'TAG_DEVICE_CANNOT_KEY',
  'TAG_KEY_LIVE_ONLY',
  'TAG_KEYSET_REQUIRED',
]);
export const isNoNext = (code: string | null) => code !== null && NO_NEXT.has(code);
export const isJobOver = (code: string | null) => code !== null && JOB_OVER.has(code);
export const isNoRetry = (code: string | null) => code !== null && NO_RETRY.has(code);
