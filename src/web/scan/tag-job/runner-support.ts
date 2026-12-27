import { type ScanTagJob, TAG_JOB_STARTS_PER_TAG } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { TagWriteErrorCodeSchema } from '../../../shared/contracts/nfc-tag-writes.ts';
import type { AbortReason, ItemSession, TagJobApi } from './api.ts';
import {
  isJobOver,
  isNoNext,
  isNoRetry,
  type PerformResult,
  type Phase,
  type RunnerState,
} from './runner-types.ts';

export const LIVE: readonly Phase[] = ['ringing', 'waitingTag', 'holding'];
export const FINISHED: readonly Phase[] = ['done', 'failed', 'cancelled'];
export const isLive = (job: ScanTagJob) => job.state === 'pending' || job.state === 'active';
export const log = (code: string) =>
  // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
  console.info(code);

/** The extras an abort carries: the write code, and the card replies a program session still holds. */
export function abortExtras(result: PerformResult) {
  const code = result.type === 'failed' ? TagWriteErrorCodeSchema.safeParse(result.code) : null;
  const responses = 'responses' in result ? result.responses : undefined;
  return {
    ...(code?.success ? { code: code.data } : {}),
    ...(responses ? { responses } : {}),
  };
}

export function abortReason(result: PerformResult): AbortReason {
  if (result.type === 'tagLost') return 'moved';
  return result.type === 'cancelled' || result.type === 'timeout' ? result.type : 'failed';
}

/** The failure of one tag, from what `perform` returned. `starts` counts tries per tag. */
export function failure(
  job: ScanTagJob,
  result: PerformResult,
  threw: boolean,
  starts: Map<string, number>,
): Partial<RunnerState> {
  const tag = 'tag' in result ? result.tag : undefined;
  const count = tag ? (starts.get(tag) ?? 0) + 1 : 1;
  if (tag) starts.set(tag, count);
  if (result.type === 'unavailable')
    return { phase: 'failed', code: 'TAG_UNSUPPORTED', reason: 'failed', canRetry: false };
  const code = result.type === 'failed' || result.type === 'refused' ? result.code : null;
  if (isJobOver(code)) return { phase: 'cancelled', code, endedBy: 'system' };
  return {
    phase: 'failed',
    code,
    reason: result.type === 'tagLost' ? 'moved' : 'failed',
    canRetry: !job.compact && !threw && !isNoRetry(code) && count < TAG_JOB_STARTS_PER_TAG,
    canNext:
      (job.kind === 'spares' || (job.kind === 'key' && job.binding === null)) &&
      isLive(job) &&
      !isNoNext(code),
  };
}

/** What a job that is no longer live on the server becomes; null while it is live. */
export function serverEnd(job: ScanTagJob): Partial<RunnerState> | null {
  if (job.state === 'done') return { phase: 'done', job };
  if (job.state === 'failed')
    return { phase: 'failed', job, canRetry: false, reason: 'failed', code: null };
  return isLive(job) ? null : { phase: 'cancelled', job, endedBy: 'system' };
}

/** Why a session that comes back after its wait ended is aborted. */
export const endReason = (patch: Partial<RunnerState>): AbortReason =>
  patch.endedBy === 'timeout' ? 'timeout' : patch.phase === 'cancelled' ? 'cancelled' : 'failed';

/** The two calls that end things on the server; a failure is logged, never thrown. */
export function serverCalls(api: TagJobApi) {
  const cancelled = new Set<string>();
  return {
    abortItem: (session: ItemSession, reason: AbortReason, result: PerformResult) =>
      api
        .abortItem(session, reason, abortExtras(result))
        .catch(() => log('scan.tag_job.abort_failed')),
    /** One cancel per job; a failed one may be sent again. */
    cancelOnServer: (id: string) => {
      if (cancelled.has(id)) return Promise.resolve();
      cancelled.add(id);
      return api.cancelTagJob(id).catch(() => {
        cancelled.delete(id);
        log('scan.tag_job.cancel_failed');
      });
    },
  };
}
