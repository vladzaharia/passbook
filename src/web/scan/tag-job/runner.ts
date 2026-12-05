import type { z } from 'zod';
import {
  type ScanTagJob,
  TAG_JOB_STARTS_PER_TAG,
  type TagJobAnyErrorCodeSchema,
} from '../../../shared/contracts/nfc-tag-jobs.ts';
import { TagWriteErrorCodeSchema } from '../../../shared/contracts/nfc-tag-writes.ts';
import type { FailInfo } from '../machine/ports.ts';
import type { TagJobApi } from './api.ts';

type ErrorCode = z.infer<typeof TagJobAnyErrorCodeSchema>;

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
  /** Why `failed`: a job code, or `moved` for a tag that left the field. */
  code: ErrorCode | null;
  reason: 'moved' | 'failed' | null;
  /** Try again is allowed (fewer than 3 starts on this tag). */
  canRetry: boolean;
  /** Who ended it, once `cancelled`. */
  endedBy: 'console' | 'device' | 'system' | null;
  /** The last read of `current` that failed, for the machine's own mapping. */
  fail: FailInfo | null;
}

/** What `perform` reports for one tag attempt. `tag` is an opaque key of the tag, for the 3-starts cap. */
export type PerformResult =
  | { type: 'written'; tag?: string }
  | { type: 'tagLost'; tag?: string; writeId?: string }
  | { type: 'failed'; code: ErrorCode; tag?: string; writeId?: string }
  | { type: 'unavailable' };

export interface PerformContext {
  signal: AbortSignal;
  api: TagJobApi;
  /** A fresh idempotency key for one start. */
  id(): string;
  /** The tag is held and the write has begun. */
  onHolding(): void;
}
/** The seam NX10c' fills: wait for a tag, start, write, verify, complete. Never throws for an expected refusal. */
export type Perform = (job: ScanTagJob, ctx: PerformContext) => Promise<PerformResult>;
export const notAvailable: Perform = async () => ({ type: 'unavailable' });

export const WAIT_IDLE_MS = 60_000;
export const POLL_MS = 5000;

export interface RunnerDeps {
  api: TagJobApi;
  perform?: Perform;
  toFail(error: unknown): FailInfo;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  id(): string;
}

export type TagJobNudge =
  | { kind: 'tagJob'; id: string; takeOver: boolean }
  | { kind: 'tagJobCancelled'; id: string };

const INITIAL: RunnerState = {
  phase: 'idle',
  job: null,
  waitedLong: false,
  code: null,
  reason: null,
  canRetry: false,
  endedBy: null,
  fail: null,
};
const LIVE: readonly Phase[] = ['ringing', 'waitingTag', 'holding'];

export function createTagJobRunner(deps: RunnerDeps) {
  const perform = deps.perform ?? notAvailable;
  let state: RunnerState = INITIAL;
  const subs = new Set<(s: RunnerState) => void>();
  let busy = false;
  let takeOver = false;
  let socketUp = true;
  let seq = 0;
  let read: AbortController | null = null;
  let run: AbortController | null = null;
  let waitTimer: unknown = null;
  let pollTimer: unknown = null;
  let disposed = false;
  const starts = new Map<string, number>();

  const set = (patch: Partial<RunnerState>) => {
    state = { ...state, ...patch };
    for (const fn of subs) fn(state);
  };
  const clearWait = () => {
    if (waitTimer !== null) deps.clearTimer(waitTimer);
    waitTimer = null;
  };
  const stopRun = () => {
    run?.abort();
    run = null;
  };
  const end = (patch: Partial<RunnerState>) => {
    clearWait();
    stopRun();
    set(patch);
  };

  async function attempt(job: ScanTagJob) {
    stopRun();
    const own = new AbortController();
    run = own;
    set({ phase: 'waitingTag', job, code: null, reason: null, canRetry: false });
    let result: PerformResult;
    try {
      result = await perform(job, {
        signal: own.signal,
        api: deps.api,
        id: deps.id,
        onHolding: () => {
          if (run === own && state.phase === 'waitingTag') set({ phase: 'holding' });
        },
      });
    } catch {
      result = { type: 'failed', code: 'TAG_WRITE_BUSY' };
    }
    if (run !== own || own.signal.aborted || disposed) return;
    run = null;
    if (result.type === 'written') {
      const before = job.doneCount;
      await refresh();
      // More tags wanted and the server counts the one just written: the next tag. A count that did not
      // move means the server disagrees with the device, so stop rather than loop.
      if (state.phase !== 'waitingTag' || !state.job) return;
      if (state.job.doneCount > before) void attempt(state.job);
      else set({ phase: 'failed', code: null, reason: 'failed', canRetry: false });
      return;
    }
    if (result.type === 'unavailable') {
      set({ phase: 'failed', code: 'TAG_UNSUPPORTED', reason: 'failed', canRetry: false });
      return;
    }
    const count = result.tag ? (starts.get(result.tag) ?? 0) + 1 : 1;
    if (result.tag) starts.set(result.tag, count);
    const moved = result.type === 'tagLost';
    const writeCode = TagWriteErrorCodeSchema.safeParse(
      result.type === 'failed' ? result.code : null,
    );
    if (result.writeId)
      deps.api
        .abortTagWrite(result.writeId, {
          reason: moved ? 'moved' : 'failed',
          ...(writeCode.success ? { code: writeCode.data } : {}),
        })
        .catch(() => undefined);
    set({
      phase: 'failed',
      code: result.type === 'failed' ? result.code : null,
      reason: moved ? 'moved' : 'failed',
      canRetry: count < TAG_JOB_STARTS_PER_TAG,
    });
  }

  function advance(job: ScanTagJob) {
    if (!busy || takeOver || job.takeOver) {
      clearWait();
      deps.api.shownTagJob(job.id).catch(() => void refresh());
      void attempt(job);
      return;
    }
    set({ phase: 'ringing', job });
    if (waitTimer === null)
      waitTimer = deps.setTimer(() => {
        waitTimer = null;
        if (state.phase === 'ringing') set({ waitedLong: true });
      }, WAIT_IDLE_MS);
  }

  async function refresh(): Promise<void> {
    if (disposed) return;
    read?.abort();
    const own = new AbortController();
    read = own;
    const mine = ++seq;
    if (state.phase === 'idle') set({ phase: 'fetching' });
    let job: ScanTagJob | null;
    try {
      job = (await deps.api.currentTagJob({ signal: own.signal })).job;
    } catch (error) {
      if (mine !== seq || own.signal.aborted) return;
      // A failed read is not a verdict: the next nudge, poll or reconnect reads again.
      set({ phase: state.phase === 'fetching' ? 'idle' : state.phase, fail: deps.toFail(error) });
      return;
    }
    if (mine !== seq || disposed) return;
    if (state.fail) set({ fail: null });
    if (!job) {
      if (state.phase === 'fetching') set({ phase: 'idle', job: null });
      else if (LIVE.includes(state.phase)) end({ phase: 'cancelled', endedBy: 'system' });
      return;
    }
    if (job.state === 'done') return end({ phase: 'done', job });
    if (job.state === 'failed')
      return end({ phase: 'failed', job, canRetry: false, reason: 'failed' });
    if (job.state === 'cancelled' || job.state === 'expired')
      return end({ phase: 'cancelled', job, endedBy: 'system' });
    if (state.phase === 'waitingTag' || state.phase === 'holding') return set({ job });
    if (state.phase === 'done' || state.phase === 'failed' || state.phase === 'cancelled') return;
    advance(job);
  }

  const syncPoll = () => {
    if (pollTimer !== null) deps.clearTimer(pollTimer);
    pollTimer = null;
    if (socketUp || disposed) return;
    pollTimer = deps.setTimer(() => {
      pollTimer = null;
      void refresh().finally(syncPoll);
    }, POLL_MS);
  };

  return {
    getState: () => state,
    subscribe(fn: (s: RunnerState) => void) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    nudge(n: TagJobNudge) {
      if (n.kind === 'tagJobCancelled') {
        if (state.job?.id === n.id && LIVE.includes(state.phase))
          end({ phase: 'cancelled', endedBy: 'console' });
        return;
      }
      // Only the Console's nudge may take a busy scan over; the device never takes itself.
      if (n.takeOver) takeOver = true;
      void refresh();
    },
    /** The scan loop is busy (a result card, an overlay) or idle. */
    setBusy(next: boolean) {
      busy = next;
      if (!busy && state.phase === 'ringing' && state.job) advance(state.job);
    },
    /** The hub socket opened or closed. A close starts the poll; an open reads once. */
    setSocket(up: boolean) {
      socketUp = up;
      syncPoll();
      if (up) void refresh();
    },
    /** The page is visible again or back online. */
    restore() {
      void refresh();
    },
    tryAgain() {
      if (state.phase === 'failed' && state.canRetry && state.job) void attempt(state.job);
    },
    cancel() {
      const job = state.job;
      if (!job || !(LIVE.includes(state.phase) || state.phase === 'failed')) return;
      end({ phase: 'cancelled', endedBy: 'device' });
      deps.api.cancelTagJob(job.id).catch(() => undefined);
    },
    /** Closes a finished card and returns to idle. */
    dismiss() {
      if (state.phase === 'done' || state.phase === 'failed' || state.phase === 'cancelled') {
        takeOver = false;
        starts.clear();
        set({ ...INITIAL });
      }
    },
    dispose() {
      disposed = true;
      read?.abort();
      stopRun();
      clearWait();
      if (pollTimer !== null) deps.clearTimer(pollTimer);
      subs.clear();
    },
  };
}
export type TagJobRunner = ReturnType<typeof createTagJobRunner>;
