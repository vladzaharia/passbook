import type { PracticeProgressUpdate } from '../../../shared/contracts/scan-practice.ts';
import type { KeyValue } from '../offline/wipe.ts';
import type { PracticeApi } from './api.ts';
import { logPracticeCode } from './log.ts';

export interface QueuedUpdate {
  /** Sort key: send order. */
  seq: number;
  at: number;
  /** The staff member the row was made for; only that person's session sends it. */
  staffId?: string;
  update: PracticeProgressUpdate;
}

export interface ProgressSync {
  /** Queue an update and try to send what is queued. */
  send(update: PracticeProgressUpdate): Promise<void>;
  /** Send the queue, oldest first; stops at the first failure that may pass (offline, 5xx, 429, 401, 403). */
  flush(): Promise<void>;
  pending(): Promise<number>;
}

const statusOf = (err: unknown): number | undefined => {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
};

/** A failure that a later try can fix: no answer, a server error or a rate limit. */
export function isRetryable(err: unknown): boolean {
  const status = statusOf(err);
  return status === undefined || status >= 500 || status === 429 || status === 408;
}

/** The session ended or the staff member changed: keep the row for after the next sign-in. */
export const isAuthFailure = (err: unknown): boolean => [401, 403].includes(statusOf(err) ?? 0);

/**
 * The offline queue. The contract carries no idempotency key, so a repeat must be harmless on the server
 * (`step_done` and `call_answered` are per step, `run_start` restarts the run) and the queue drops an exact
 * repeat of a row it already holds. A row added while a flush runs goes out in the same flush.
 */
export function createProgressSync(deps: {
  api: Pick<PracticeApi, 'sendUpdate'>;
  kv: KeyValue<QueuedUpdate>;
  now: () => number;
  retryable?: (err: unknown) => boolean;
  /** The signed-in staff member. Rows of another person wait for their owner to sign in again. */
  staffId?: () => string | undefined;
}): ProgressSync {
  const retryable = deps.retryable ?? isRetryable;
  const ready = deps.kv.all().then((rows) => rows.reduce((m, r) => Math.max(m, r.seq), 0));
  let seq = 0;
  let chain: Promise<unknown> = Promise.resolve();
  let flushing: Promise<void> | null = null;
  let dirty = false;

  async function enqueue(update: PracticeProgressUpdate): Promise<void> {
    seq = Math.max(seq, await ready);
    const staffId = deps.staffId?.();
    // Only a repeat that is harmless to merge is dropped; a second run_start or chapter_reset is a new event.
    if (update.kind === 'step_done' || update.kind === 'call_answered') {
      const key = JSON.stringify(update);
      const rows = await deps.kv.all();
      if (rows.some((r) => r.staffId === staffId && JSON.stringify(r.update) === key)) return;
    }
    seq += 1;
    await deps.kv.set(String(seq), { seq, at: deps.now(), staffId, update });
    dirty = true;
  }

  /** One pass over the queue; false when it stopped on a failure that a later flush may fix. */
  async function pass(): Promise<boolean> {
    const rows = (await deps.kv.all()).sort((a, b) => a.seq - b.seq);
    const who = deps.staffId?.();
    for (const row of rows) {
      if (row.staffId !== who) {
        // Kept for its owner. A row with no owner on record can never match a signed-in person: dropped.
        if (row.staffId !== undefined) continue;
        logPracticeCode('scan.practice_update_orphaned', { kind: row.update.kind });
        await deps.kv.remove(String(row.seq));
        continue;
      }
      try {
        await deps.api.sendUpdate(row.update);
      } catch (err) {
        const status = statusOf(err);
        if (isAuthFailure(err)) {
          logPracticeCode('scan.practice_sync_unauthorized', { status });
          return false;
        }
        if (retryable(err)) return false;
        logPracticeCode('scan.practice_update_dropped', { status, kind: row.update.kind });
      }
      await deps.kv.remove(String(row.seq));
    }
    return true;
  }

  async function run(): Promise<void> {
    do {
      dirty = false;
      if (!(await pass())) return;
    } while (dirty);
  }

  const flush = () => {
    dirty = true;
    flushing ??= run().finally(() => {
      flushing = null;
    });
    return flushing;
  };

  return {
    async send(update) {
      const queued = chain.then(() => enqueue(update));
      chain = queued.then(
        () => undefined,
        () => undefined,
      );
      await queued;
      await flush();
    },
    flush,
    pending: async () => (await deps.kv.all()).length,
  };
}
