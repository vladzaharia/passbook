import type { PracticeProgressUpdate } from '../../../shared/contracts/scan-practice.ts';
import type { KeyValue } from '../offline/wipe.ts';
import type { PracticeApi } from './api.ts';

export interface QueuedUpdate {
  /** Sort key: send order. */
  seq: number;
  at: number;
  update: PracticeProgressUpdate;
}

export interface ProgressSync {
  /** Queue an update and try to send what is queued. */
  send(update: PracticeProgressUpdate): Promise<void>;
  /** Send the queue, oldest first; stops at the first failure that may pass (offline, 5xx, 429). */
  flush(): Promise<void>;
  pending(): Promise<number>;
}

/** A failure that a later try can fix: no answer, a server error or a rate limit. Others are dropped. */
export function isRetryable(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status !== 'number') return true;
  return status >= 500 || status === 429 || status === 408;
}

export function createProgressSync(deps: {
  api: Pick<PracticeApi, 'sendUpdate'>;
  kv: KeyValue<QueuedUpdate>;
  now: () => number;
  retryable?: (err: unknown) => boolean;
}): ProgressSync {
  const retryable = deps.retryable ?? isRetryable;
  let seq = 0;
  let flushing: Promise<void> | null = null;

  async function run(): Promise<void> {
    const rows = (await deps.kv.all()).sort((a, b) => a.seq - b.seq);
    for (const row of rows) {
      try {
        await deps.api.sendUpdate(row.update);
      } catch (err) {
        if (retryable(err)) return;
      }
      await deps.kv.remove(String(row.seq));
    }
  }

  const flush = () => {
    flushing ??= run().finally(() => {
      flushing = null;
    });
    return flushing;
  };

  return {
    async send(update) {
      const rows = await deps.kv.all();
      seq = Math.max(seq, ...rows.map((r) => r.seq)) + 1;
      await deps.kv.set(String(seq), { seq, at: deps.now(), update });
      await flush();
    },
    flush,
    pending: async () => (await deps.kv.all()).length,
  };
}
