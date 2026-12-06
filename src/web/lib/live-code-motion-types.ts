/** The DOM surface the motion touches, typed locally so the Worker project (no DOM lib) can import it. */
export interface MotionAnim {
  cancel(): void;
  play(): void;
  pause(): void;
  playbackRate: number;
  effect?: unknown;
  animationName?: string;
}
export interface MotionEl {
  classList: { contains(c: string): boolean };
  getAttribute(n: string): string | null;
  querySelectorAll(q: string): ArrayLike<MotionEl>;
  closest(q: string): MotionEl | null;
  /** `never` parameters accept the DOM's own `animate`; calls go through `run`. */
  animate?(keys: never, opts: never): MotionAnim;
  getAnimations?(): MotionAnim[];
}
export interface MotionGlobals {
  matchMedia?: (q: string) => {
    matches: boolean;
    addEventListener?: (t: string, cb: () => void) => void;
    removeEventListener: (t: string, cb: () => void) => void;
  };
  IntersectionObserver?: new (
    cb: (es: { isIntersecting: boolean }[]) => void,
  ) => { observe(el: unknown): void; disconnect(): void };
  getComputedStyle?: (el: unknown) => { fill: string };
}

export interface LiveCodeMotionEnv {
  /** Seed of the first mark; each attached mark takes the next one. Default: random. */
  seed?: number;
  timer?: { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
  /** True while the user asks for reduced motion. */
  reduced?: () => boolean;
  /** Calls back when the reduced-motion preference changes; returns the unsubscribe. */
  watchReduced?: (cb: () => void) => () => void;
  /** Calls back with whether the mark is on screen; returns the unsubscribe. */
  observe?: (svg: MotionEl, cb: (visible: boolean) => void) => () => void;
}

export interface LiveCodeMotionHandle {
  /** A new code arrived: pops come sooner and the ring laps fast for a moment. */
  fresh: () => void;
  dispose: () => void;
}
