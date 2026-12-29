import type { ScanTagJob } from '../../../shared/contracts/nfc-tag-jobs.ts';
import type { AbortReason } from './api.ts';
import {
  abortReason,
  endReason,
  FINISHED,
  failure,
  isLive,
  LIVE,
  log,
  serverCalls,
  serverEnd,
} from './runner-support.ts';
import { createRunnerTimers } from './runner-timers.ts';
import {
  COUNT_MISMATCH,
  INITIAL,
  notAvailable,
  type PerformResult,
  type RunnerDeps,
  type RunnerState,
  type TagJobNudge,
} from './runner-types.ts';

export * from './runner-types.ts';

export function createTagJobRunner(deps: RunnerDeps) {
  const perform = deps.perform ?? notAvailable;
  let state: RunnerState = INITIAL;
  const subs = new Set<(s: RunnerState) => void>();
  let [busy, takeOver, socketUp, seq, runs] = [false, false, true, 0, 0];
  let read: AbortController | null = null;
  let run: AbortController | null = null;
  let finalCompact: ScanTagJob | null = null;
  /** What to become once the tag in hand is finished: a cancel or an end that arrived mid-write. */
  let pendingEnd: Partial<RunnerState> | null = null;
  const reasons = new WeakMap<AbortController, AbortReason>();
  let [reread, disposed] = [false, false];
  const [starts, dismissed] = [new Map<string, number>(), new Set<string>()];

  const set = (patch: Partial<RunnerState>) => {
    state = { ...state, ...patch };
    for (const fn of subs) fn(state);
  };
  const stopRun = (reason: AbortReason = 'failed') => {
    runs++;
    if (run) reasons.set(run, reason);
    run?.abort();
    run = null;
    finalCompact = null;
  };
  const timers = createRunnerTimers(deps, {
    idle() {
      const job = state.job;
      if (state.phase !== 'waitingTag' || !job) return;
      end({ phase: 'cancelled', endedBy: 'timeout' });
      void cancelOnServer(job.id);
    },
    expiry: () => void refresh(),
    waited: () => state.phase === 'ringing' && set({ waitedLong: true }),
    hold() {
      const job = state.job;
      if (state.phase !== 'holding' || !job) return;
      log('scan.tag_job.hold_stuck');
      stopRun('timeout');
      end(pendingEnd ?? { phase: 'failed', reason: 'failed', code: null, canRetry: false });
      if (!pendingEnd) void cancelOnServer(job.id);
    },
    poll: () => void refresh().finally(syncPoll),
  });
  const end = (patch: Partial<RunnerState>) => {
    timers.stopJob();
    stopRun(endReason(patch));
    pendingEnd = null;
    takeOver = false;
    set({ canNext: false, ending: false, ...patch });
    if (reread) void refresh();
    reread = false;
  };
  /** A cancel or an end: at once while waiting for a tag, after this tag while one is held. */
  const finish = (patch: Partial<RunnerState>) => {
    if (state.phase !== 'holding') return end(patch);
    pendingEnd = patch;
    set({ ending: patch.phase === 'cancelled' });
  };
  const { abortItem, cancelOnServer } = serverCalls(deps.api);

  /** The server counts the tag just written before the device goes on: re-read once if it does not yet. */
  async function afterWritten(started: number, id: string) {
    set({ phase: 'waitingTag' });
    const mine = runs; // a read that returns after another run or job took over is dropped
    const stale = () => disposed || runs !== mine || state.job?.id !== id;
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
      if (stale()) return;
      read?.abort();
      seq++;
      // The compact receipt confirms both activation and the count. Current only lists live jobs.
      if (!job && finalCompact)
        return end({
          phase: 'done',
          job: { ...finalCompact, state: 'done', doneCount: started + 1 },
        });
      if (!job) return end({ phase: 'cancelled', endedBy: 'system' });
      apply(job);
      if (state.phase !== 'waitingTag' || !state.job) return;
      if (state.job.doneCount > started) return void attempt(state.job);
    }
    if (stale()) return;
    finalCompact = null;
    if (lastError) {
      // The count could not be read: not a failure of the tag. A later read picks the job up again.
      log('scan.tag_job.read_failed');
      set({ phase: 'idle', fail: deps.toFail(lastError) });
      return void timers.armPoll();
    }
    log('scan.tag_job.count_mismatch');
    set({ phase: 'failed', code: COUNT_MISMATCH, reason: 'failed', canRetry: false });
  }

  async function attempt(job: ScanTagJob) {
    stopRun();
    const own = new AbortController();
    run = own;
    const started = job.doneCount;
    const final =
      job.compact && job.kind === 'write' && started + 1 === job.targetCount ? job : null;
    set({ phase: 'waitingTag', job, code: null, reason: null, canRetry: false, canNext: false });
    timers.armIdle();
    let result: PerformResult;
    let threw = false;
    try {
      result = await perform(job, {
        signal: own.signal,
        api: deps.api,
        id: deps.id,
        onHolding: () => {
          if (run !== own || state.phase !== 'waitingTag') return;
          timers.clearIdle();
          timers.armHold();
          finalCompact = final;
          set({ phase: 'holding' });
        },
      });
    } catch {
      log('scan.tag_job.perform_threw');
      threw = true;
      result = { type: 'failed', code: 'TAG_PROGRAM_RELAY' };
    }
    timers.clearHold();
    const session = 'session' in result ? result.session : undefined;
    if (run !== own || disposed) {
      // The wait ended first; a session that still came back is never left open.
      return void (session && abortItem(session, reasons.get(own) ?? 'failed', result));
    }
    run = null;
    const ending = pendingEnd;
    finalCompact = result.type === 'written' ? final : null;
    if (result.type === 'written') return ending ? end(ending) : afterWritten(started, job.id);
    if (session) abortItem(session, abortReason(result), result);
    if (result.type === 'cancelled') {
      if (ending) return end(ending);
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
      timers.clearWait();
      deps.api.shownTagJob(job.id).catch(() => void refresh());
      void attempt(job);
      return;
    }
    set({ phase: 'ringing', job });
    timers.armWait();
  }

  function apply(job: ScanTagJob) {
    if (dismissed.has(job.id))
      return void (state.phase === 'fetching' && set({ phase: 'idle', job: null }));
    const cur = state.job;
    if (cur && cur.id !== job.id && LIVE.includes(state.phase)) {
      // Another job replaced this one (cancel and redo): end this one, then read the new one.
      if (!isLive(job)) return;
      reread = true;
      if (!pendingEnd) finish({ phase: 'cancelled', endedBy: 'system' });
      return;
    }
    if (FINISHED.includes(state.phase)) {
      if (state.job?.id === job.id) return void set({ job });
      if (!isLive(job)) return;
      set({ ...INITIAL });
    }
    const over = serverEnd(job);
    if (over) return finish(over);
    timers.armExpiry(job.expiresAt);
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
      // A refresh can see the finished job disappear before the receipt or its follow-up read.
      if (finalCompact) return;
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
    timers.clearPoll();
    if (!socketUp && !disposed) timers.armPoll();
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
      if (
        !job ||
        !(LIVE.includes(state.phase) || state.phase === 'failed' || state.phase === 'idle')
      )
        return;
      finish({ phase: 'cancelled', endedBy: 'device' });
      void cancelOnServer(job.id);
    },
    /** Closes a finished card, then reads again for a job that came meanwhile. */
    dismiss() {
      if (!FINISHED.includes(state.phase)) return;
      const finished = state.job;
      if (finished) dismissed.add(finished.id);
      if (state.phase === 'failed' && finished && isLive(finished))
        void cancelOnServer(finished.id);
      takeOver = false;
      starts.clear();
      set({ ...INITIAL });
      void refresh();
    },
    dispose() {
      disposed = true;
      read?.abort();
      stopRun();
      timers.stopJob();
      timers.clearPoll();
      subs.clear();
    },
  };
}
export type TagJobRunner = ReturnType<typeof createTagJobRunner>;
