import { type ScanTagJob, TAG_JOB_STARTS_PER_TAG } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { TagWriteErrorCodeSchema } from '../../../shared/contracts/nfc-tag-writes.ts';
import type { AbortReason } from './api.ts';
import {
  isJobOver,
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
  const code = result.type === 'failed' ? result.code : null;
  if (isJobOver(code)) return { phase: 'cancelled', code, endedBy: 'system' };
  return {
    phase: 'failed',
    code,
    reason: result.type === 'tagLost' ? 'moved' : 'failed',
    canRetry: !threw && !isNoRetry(code) && count < TAG_JOB_STARTS_PER_TAG,
    canNext: job.kind === 'spares' && isLive(job),
  };
}
