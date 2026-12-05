import { TAG_JOB_IDLE_MS } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { EXPIRY_GRACE_MS, POLL_MS, type RunnerDeps, WAIT_IDLE_MS } from './runner-types.ts';

interface TimerEvents {
  /** No tag came for the idle window. */
  idle(): void;
  /** The job's expiry time passed. */
  expiry(): void;
  /** A ringing job waited long for the scan to clear. */
  waited(): void;
  /** The poll interval passed (socket down). */
  poll(): void;
}

/** The runner's four timers; each is at most one at a time. */
export function createRunnerTimers(
  deps: Pick<RunnerDeps, 'setTimer' | 'clearTimer' | 'now'>,
  on: TimerEvents,
) {
  let wait: unknown = null;
  let poll: unknown = null;
  let idle: unknown = null;
  let expiry: unknown = null;
  let armedFor = -1;
  const stop = (h: unknown) => {
    if (h !== null) deps.clearTimer(h);
    return null;
  };
  return {
    armIdle() {
      idle = stop(idle);
      idle = deps.setTimer(() => {
        idle = null;
        on.idle();
      }, TAG_JOB_IDLE_MS);
    },
    clearIdle() {
      idle = stop(idle);
    },
    armExpiry(expiresAt: number) {
      if (armedFor === expiresAt) return;
      expiry = stop(expiry);
      armedFor = expiresAt;
      expiry = deps.setTimer(
        () => {
          expiry = null;
          on.expiry();
        },
        Math.max(0, expiresAt - deps.now()) + EXPIRY_GRACE_MS,
      );
    },
    armWait() {
      if (wait === null)
        wait = deps.setTimer(() => {
          wait = null;
          on.waited();
        }, WAIT_IDLE_MS);
    },
    clearWait() {
      wait = stop(wait);
    },
    armPoll() {
      poll = stop(poll);
      poll = deps.setTimer(() => {
        poll = null;
        on.poll();
      }, POLL_MS);
    },
    clearPoll() {
      poll = stop(poll);
    },
    /** The wait, idle and expiry timers of one job. */
    stopJob() {
      wait = stop(wait);
      idle = stop(idle);
      expiry = stop(expiry);
      armedFor = -1;
    },
  };
}
