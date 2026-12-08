import { CLOCK_STEP_MAX_MS, HIDDEN_DESTROY_MS } from './budget.ts';

export interface ClockDeps extends Partial<TimerDeps> {
  now?: () => number;
  raf?: (fn: (now: number) => void) => number;
  caf?: (id: number) => void;
}

/** Real timers unless the caller injects its own. */
export const timerDeps = (d: Partial<TimerDeps>): TimerDeps => ({
  setTimer: d.setTimer ?? ((fn, ms) => setTimeout(fn, ms)),
  clearTimer: d.clearTimer ?? ((id) => clearTimeout(id as number)),
});

export interface StageClock {
  /** Stage time in ms: it advances while running (at most 100 ms a frame) and, in real time, while dozing. */
  time(): number;
  after(ms: number, fn: () => void): void;
  clear(): void;
  /** Runs on frames; true when it was not already running. */
  run(): boolean;
  /** No frames: due timers fire from one real timer at a time (a held frame, a still). */
  doze(): void;
  halt(): void;
}

/**
 * The stage's own clock. `onFrame` sees each raw frame timestamp first and returns true to stop
 * (the frame guard stepped to stills); `onStep` runs after the due timers with the clamped step.
 * Dozing requests no frame, so neither runs.
 */
export function createStageClock(
  deps: ClockDeps,
  onFrame: (ts: number) => boolean,
  onStep: (dt: number) => void,
): StageClock {
  let vt = 0,
    last = 0,
    frame = 0,
    on = false,
    dozing = false,
    dz0 = 0,
    wake: unknown = null;
  let timers: { at: number; fn: () => void }[] = [];
  const { setTimer, clearTimer } = timerDeps(deps);
  const d = {
    now: deps.now ?? (() => performance.now()),
    raf: deps.raf ?? ((fn: (now: number) => void) => requestAnimationFrame(fn)),
    caf: deps.caf ?? ((id: number) => cancelAnimationFrame(id)),
  };
  const fire = () => {
    const due = timers.filter((q) => q.at <= vt);
    timers = timers.filter((q) => q.at > vt);
    for (const q of due) q.fn();
  };
  const settle = () => {
    if (!dozing) return;
    const n = d.now();
    vt += Math.max(0, n - dz0);
    dz0 = n;
  };
  const unarm = () => {
    if (wake !== null) clearTimer(wake);
    wake = null;
  };
  const arm = () => {
    unarm();
    if (!dozing || !timers.length) return;
    const next = Math.min(...timers.map((q) => q.at));
    wake = setTimer(
      () => {
        wake = null;
        settle();
        fire();
        arm();
      },
      Math.max(0, next - vt),
    );
  };
  const wakeUp = () => {
    settle();
    dozing = false;
    unarm();
  };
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
    fire();
    onStep(dt);
    // A timer may have halted the clock (stills, pause); only a running clock asks for a frame.
    if (on && !frame) frame = d.raf(tick);
  };
  const clock: StageClock = {
    time: () => (dozing ? vt + Math.max(0, d.now() - dz0) : vt),
    after(ms, fn) {
      timers.push({ at: clock.time() + ms, fn });
      if (dozing) arm();
    },
    clear() {
      timers = [];
      unarm();
    },
    run() {
      wakeUp();
      if (on) return false;
      on = true;
      last = d.now();
      frame = d.raf(tick);
      return true;
    },
    doze() {
      clock.halt();
      dozing = true;
      dz0 = d.now();
      arm();
    },
    halt() {
      wakeUp();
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
