import { CLOCK_STEP_MAX_MS, HIDDEN_DESTROY_MS } from './budget.ts';

export interface ClockDeps {
  now: () => number;
  raf: (fn: (now: number) => void) => number;
  caf: (id: number) => void;
}

export interface StageClock {
  /** Stage time in ms: it advances only while running, at most 100 ms a frame. */
  time(): number;
  after(ms: number, fn: () => void): void;
  clear(): void;
  run(): void;
  halt(): void;
}

/**
 * The stage's own clock. `onFrame` sees each raw frame timestamp first and returns true to stop
 * (the frame guard stepped to stills); `onStep` runs after the due timers with the clamped step.
 */
export function createStageClock(
  d: ClockDeps,
  onFrame: (ts: number) => boolean,
  onStep: (dt: number) => void,
): StageClock {
  let vt = 0,
    last = 0,
    frame = 0,
    on = false;
  let timers: { at: number; fn: () => void }[] = [];
  const tick = (ts: number) => {
    frame = 0;
    if (!on) return;
    if (onFrame(ts)) {
      on = false;
      return;
    }
    const dt = Math.min(Math.max(ts - last, 0), CLOCK_STEP_MAX_MS);
    last = ts;
    vt += dt;
    const due = timers.filter((q) => q.at <= vt);
    timers = timers.filter((q) => q.at > vt);
    for (const q of due) q.fn();
    onStep(dt);
    // A timer may have halted the clock (stills, pause); only a running clock asks for a frame.
    if (on && !frame) frame = d.raf(tick);
  };
  const clock: StageClock = {
    time: () => vt,
    after: (ms, fn) => void timers.push({ at: vt + ms, fn }),
    clear() {
      timers = [];
    },
    run() {
      if (on) return;
      on = true;
      last = d.now();
      frame = d.raf(tick);
    },
    halt() {
      on = false;
      if (frame) d.caf(frame);
      frame = 0;
    },
  };
  return clock;
}

export interface VisibilitySource {
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', fn: () => void): void;
  removeEventListener(type: 'visibilitychange', fn: () => void): void;
}

export interface TimerDeps {
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (id: unknown) => void;
}

/** Hidden calls `hide` at once and `expire` after 60 s hidden; visible again calls `show`. Returns the unsubscribe. */
export function watchVisibility(
  vis: VisibilitySource | undefined,
  t: TimerDeps,
  on: { hide(): void; expire(): void; show(): void },
): () => void {
  if (!vis) return () => {};
  let timer: unknown = null;
  const change = () => {
    t.clearTimer(timer);
    if (vis.hidden) {
      on.hide();
      timer = t.setTimer(on.expire, HIDDEN_DESTROY_MS);
    } else on.show();
  };
  vis.addEventListener('visibilitychange', change);
  if (vis.hidden) change();
  return () => {
    t.clearTimer(timer);
    vis.removeEventListener('visibilitychange', change);
  };
}
