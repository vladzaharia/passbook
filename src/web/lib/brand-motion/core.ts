// The brand motion engine's core: easing, one frame loop for every tween, and inline style save and
// restore. Everything the engine writes is put back by reset(). Time comes from an injected clock.

/** What the engine reads time from. Tests pass a virtual clock; the default is the page's. */
export interface MotionClock {
  now(): number;
  frame(cb: () => void): void;
}

const pageClock: MotionClock = {
  now: () => performance.now(),
  frame: (cb) => {
    requestAnimationFrame(cb);
  },
};
let clock = pageClock;

/** Swap the clock (tests); with no argument, back to the page's. A frame asked of the old one is
 * dropped; running tweens go on with the new one. */
export function setMotionClock(next?: MotionClock): void {
  clock = next ?? pageClock;
  idle();
  if (live.size) {
    ticking = true;
    tick();
  }
}

export type Ease = (t: number) => number;

const bez =
  (x1: number, y1: number, x2: number, y2: number): Ease =>
  (t) => {
    if (t <= 0 || t >= 1) return t;
    let u = t;
    for (let i = 0; i < 6; i++) {
      const x = 3 * x1 * u * (1 - u) ** 2 + 3 * x2 * u * u * (1 - u) + u ** 3 - t;
      const dx = 3 * x1 * (1 - u) ** 2 + 6 * (x2 - x1) * u * (1 - u) + 3 * (1 - x2) * u * u;
      if (Math.abs(x) < 1e-5 || !dx) break;
      u = Math.min(1, Math.max(0, u - x / dx));
    }
    return 3 * y1 * u * (1 - u) ** 2 + 3 * y2 * u * u * (1 - u) + u ** 3;
  };

export const EASE = {
  standard: bez(0.2, 0, 0, 1),
  enter: bez(0, 0, 0, 1),
  exit: bez(0.3, 0, 1, 1),
  emphasized: bez(0.05, 0.7, 0.1, 1),
  linear: (t: number) => t,
  // about 6% overshoot, settles at 1
  pop: (t: number) => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2,
} satisfies Record<string, Ease>;
export type EaseName = keyof typeof EASE;

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

type Styled = Element & ElementCSSInlineStyle;
const saved = new WeakMap<Element, Map<string, string>>();

/** Write an inline style, remembering the value it replaces. */
export function setStyle(el: Element, prop: string, v: string): void {
  const s = saved.get(el) ?? new Map<string, string>();
  saved.set(el, s);
  const style = (el as Styled).style;
  if (!s.has(prop)) s.set(prop, style.getPropertyValue(prop));
  style.setProperty(prop, v);
}

/** Put back what setStyle replaced: the listed properties, or all of them. */
export function unsetStyle(el: Element, props?: readonly string[]): void {
  const s = saved.get(el);
  if (!s) return;
  const style = (el as Styled).style;
  for (const p of props ?? [...s.keys()]) {
    if (!s.has(p)) continue;
    const was = s.get(p);
    if (was) style.setProperty(p, was);
    else style.removeProperty(p);
    s.delete(p);
  }
}

interface Tween {
  step(t: number): void;
  stop(done?: boolean): void;
}
const live = new Set<Tween>();
const runs = new WeakMap<Element, Set<Tween>>();
const cleanups = new WeakMap<Element, Array<() => void>>();
let ticking = false;
// Bumped when the loop goes idle early, so a frame already asked for does not start a second loop.
let gen = 0;
const idle = () => {
  ticking = false;
  gen++;
};

const tick = () => {
  const g = gen;
  clock.frame(() => {
    if (g === gen) loop();
  });
};
const loop = () => {
  const t = clock.now();
  for (const tw of [...live]) tw.step(t);
  ticking = live.size > 0;
  if (ticking) tick();
};

export interface TweenOptions {
  delay?: number;
  dur?: number;
  ease?: EaseName | Ease;
  /** Called every frame with the eased and the raw progress, 0 to 1. */
  update: (e: number, p: number) => void;
}

/** One tween on `host`; resolves at its end. A stopped tween never resolves: its chain ends there. */
export function tween(
  host: Element,
  { delay = 0, dur = 200, ease = 'standard', update }: TweenOptions,
): Promise<void> {
  const e = typeof ease === 'function' ? ease : EASE[ease];
  const t0 = clock.now();
  const own = runs.get(host) ?? new Set<Tween>();
  runs.set(host, own);
  return new Promise((resolve) => {
    const tw: Tween = {
      step(t) {
        const p = clamp((t - t0 - delay) / dur);
        update(e(p), p);
        if (p >= 1) tw.stop(true);
      },
      stop(done) {
        live.delete(tw);
        own.delete(tw);
        if (done) resolve();
      },
    };
    update(0, 0);
    own.add(tw);
    live.add(tw);
    if (!ticking) {
      ticking = true;
      tick();
    }
  });
}

/** Run `fn` when the motion on `host` stops or resets (removes parts added for the run). */
export function onStop(host: Element, fn: () => void): void {
  const list = cleanups.get(host);
  if (list) list.push(fn);
  else cleanups.set(host, [fn]);
}

/** Stop every tween on `host` where it stands. */
export function stop(host: Element): void {
  for (const tw of [...(runs.get(host) ?? [])]) tw.stop();
  if (!live.size) idle();
  const list = cleanups.get(host);
  cleanups.delete(host);
  for (const fn of list ?? []) fn();
}

/** Stop and return to the rest pose: every inline value the engine wrote is put back. */
export function reset(host: Element): void {
  stop(host);
  unsetStyle(host);
  for (const el of host.querySelectorAll('*')) unsetStyle(el);
  host.removeAttribute('data-pb');
}
