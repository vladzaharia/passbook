import { type ScanTagJob, TAG_JOB_IDLE_MS } from '../../../shared/contracts/nfc-tag-jobs.ts';
import type { AbortReason, ItemSession } from './api.ts';
import {
  abortExtras,
  abortReason,
  FINISHED,
  failure,
  isLive,
  LIVE,
  log,
} from './runner-support.ts';
import {
  COUNT_MISMATCH,
  EXPIRY_GRACE_MS,
  INITIAL,
  notAvailable,
  type PerformResult,
  POLL_MS,
  type RunnerDeps,
  type RunnerState,
  type TagJobNudge,
  WAIT_IDLE_MS,
} from './runner-types.ts';

export * from './runner-types.ts';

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
  let idleTimer: unknown = null;
  let expiryTimer: unknown = null;
  let armedFor = -1;
  /** What to become once the tag in hand is finished: a cancel or an end that arrived mid-write. */
  let pendingEnd: Partial<RunnerState> | null = null;
  let disposed = false;
  const starts = new Map<string, number>();
  const dismissed = new Set<string>();

  const set = (patch: Partial<RunnerState>) => {
    state = { ...state, ...patch };
    for (const fn of subs) fn(state);
  };
  const stop = (h: unknown) => {
    if (h !== null) deps.clearTimer(h);
    return null;
  };
  const stopRun = () => {
    run?.abort();
    run = null;
  };
  const stopTimers = () => {
    waitTimer = stop(waitTimer);
    idleTimer = stop(idleTimer);
    expiryTimer = stop(expiryTimer);
    armedFor = -1;
  };
  const end = (patch: Partial<RunnerState>) => {
    stopTimers();
    stopRun();
    pendingEnd = null;
    takeOver = false;
    set({ canNext: false, ending: false, ...patch });
  };
  /** A cancel or an end: at once while waiting for a tag, after this tag while one is held. */
  const finish = (patch: Partial<RunnerState>) => {
    if (state.phase !== 'holding') return end(patch);
    pendingEnd = patch;
    set({ ending: true });
  };
  const abortItem = (session: ItemSession, reason: AbortReason, result: PerformResult) =>
    deps.api
      .abortItem(session, reason, abortExtras(result))
      .catch(() => log('scan.tag_job.abort_failed'));
  const cancelOnServer = (id: string) =>
    deps.api.cancelTagJob(id).catch(() => log('scan.tag_job.cancel_failed'));

  function armIdle() {
    idleTimer = stop(idleTimer);
    idleTimer = deps.setTimer(() => {
      idleTimer = null;
      const job = state.job;
      if (state.phase !== 'waitingTag' || !job) return;
      end({ phase: 'cancelled', endedBy: 'timeout' });
      void cancelOnServer(job.id);
    }, TAG_JOB_IDLE_MS);
  }
  function armExpiry(job: ScanTagJob) {
    if (armedFor === job.expiresAt) return;
    expiryTimer = stop(expiryTimer);
    armedFor = job.expiresAt;
    expiryTimer = deps.setTimer(
      () => {
        expiryTimer = null;
        void refresh();
      },
      Math.max(0, job.expiresAt - deps.now()) + EXPIRY_GRACE_MS,
    );
  }

  /** The server counts the tag just written before the device goes on: re-read once if it does not yet. */
  async function afterWritten(started: number) {
    set({ phase: 'waitingTag' });
    let lastError: unknown = null;
    for (let i = 0; i < 2; i++) {
      let job: ScanTagJob | null;
      try {
        job = (await deps.api.currentTagJob()).job;
        lastError = null;
      } catch (error) {
        lastError = error;
        continue;
      }
      if (disposed || state.phase !== 'waitingTag') return;
      read?.abort();
      seq++;
      if (!job) return end({ phase: 'cancelled', endedBy: 'system' });
      apply(job);
      if (state.phase !== 'waitingTag' || !state.job) return;
      if (state.job.doneCount > started) return void attempt(state.job);
    }
    if (disposed || state.phase !== 'waitingTag') return;
    log('scan.tag_job.count_mismatch');
    set({
      phase: 'failed',
      code: lastError ? null : COUNT_MISMATCH,
      reason: 'failed',
      canRetry: false,
      fail: lastError ? deps.toFail(lastError) : state.fail,
    });
  }

  async function attempt(job: ScanTagJob) {
    stopRun();
    const own = new AbortController();
    run = own;
    const started = job.doneCount;
    set({ phase: 'waitingTag', job, code: null, reason: null, canRetry: false, canNext: false });
    armIdle();
    let result: PerformResult;
    let threw = false;
    try {
      result = await perform(job, {
        signal: own.signal,
        api: deps.api,
        id: deps.id,
        onHolding: () => {
          if (run !== own || state.phase !== 'waitingTag') return;
          idleTimer = stop(idleTimer);
          set({ phase: 'holding' });
        },
      });
    } catch {
      log('scan.tag_job.perform_threw');
      threw = true;
      result = { type: 'failed', code: 'TAG_PROGRAM_RELAY' };
    }
    const session = 'session' in result ? result.session : undefined;
    if (run !== own || disposed) {
      // The wait ended first; a session that still came back is never left open.
      return void (session && abortItem(session, 'failed', result));
    }
    run = null;
    const ending = pendingEnd;
    if (result.type === 'written') return ending ? end(ending) : afterWritten(started);
    if (session) abortItem(session, abortReason(result), result);
    if (result.type === 'cancelled') {
      end({ phase: 'cancelled', endedBy: 'device' });
      return void cancelOnServer(job.id);
    }
    const patch = failure(job, result, threw, starts);
    if (ending) return end(ending);
    if (patch.phase === 'cancelled') {
      end(patch);
      return void refresh();
    }
    set(patch);
  }

  function advance(job: ScanTagJob) {
    if (!busy || takeOver || job.takeOver) {
      waitTimer = stop(waitTimer);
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

  function apply(job: ScanTagJob) {
    if (dismissed.has(job.id))
      return void (state.phase === 'fetching' && set({ phase: 'idle', job: null }));
    if (FINISHED.includes(state.phase)) {
      if (state.job?.id === job.id) return void set({ job });
      // A new job replaces a finished card.
      if (!isLive(job)) return;
      set({ ...INITIAL });
    }
    if (job.state === 'done') return finish({ phase: 'done', job });
    if (job.state === 'failed')
      return finish({
        phase: 'failed',
        job,
        canRetry: false,
        reason: 'failed',
        code: null,
      });
    if (!isLive(job)) return finish({ phase: 'cancelled', job, endedBy: 'system' });
    armExpiry(job);
    if (state.phase === 'waitingTag' || state.phase === 'holding') return void set({ job });
    advance(job);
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
      set({ phase: state.phase === 'fetching' ? 'idle' : state.phase, fail: deps.toFail(error) });
      return;
    }
    if (mine !== seq || disposed) return;
    if (state.fail) set({ fail: null });
    if (!job) {
      if (state.phase === 'fetching') set({ phase: 'idle', job: null });
      else if (LIVE.includes(state.phase)) finish({ phase: 'cancelled', endedBy: 'system' });
      return;
    }
    apply(job);
  }

  const again = (allowed: 'canRetry' | 'canNext') => {
    if (state.phase === 'failed' && state[allowed] && state.job) void attempt(state.job);
  };
  const syncPoll = () => {
    pollTimer = stop(pollTimer);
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
          finish({ phase: 'cancelled', endedBy: 'console' });
        return;
      }
      // Only the Console's nudge may take a busy scan over; the device never takes itself.
      if (n.takeOver) takeOver = true;
      void refresh();
    },
    setBusy(next: boolean) {
      busy = next;
      if (!busy && state.phase === 'ringing' && state.job) advance(state.job);
    },
    setSocket(up: boolean) {
      socketUp = up;
      syncPoll();
      if (up) void refresh();
    },
    restore: () => void refresh(),
    tryAgain: () => again('canRetry'),
    /** Spares: go on with another tag after a failed one. */
    nextTag: () => again('canNext'),
    /** From the device. While a tag is held this means "after this tag". */
    cancel() {
      const job = state.job;
      if (!job || !(LIVE.includes(state.phase) || state.phase === 'failed')) return;
      finish({ phase: 'cancelled', endedBy: 'device' });
      void cancelOnServer(job.id);
    },
    /** Closes a finished card, then reads again for a job that came meanwhile. */
    dismiss() {
      if (!FINISHED.includes(state.phase)) return;
      if (state.job) dismissed.add(state.job.id);
      takeOver = false;
      starts.clear();
      set({ ...INITIAL });
      void refresh();
    },
    dispose() {
      disposed = true;
      read?.abort();
      stopRun();
      stopTimers();
      pollTimer = stop(pollTimer);
      subs.clear();
    },
  };
}
export type TagJobRunner = ReturnType<typeof createTagJobRunner>;
