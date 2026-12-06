/**
 * LiveCode motion for holder pages: the portal plate and the door's `/p/live.js`. Ported from the
 * rolling-indicator reference (lc-motion.js), shimmer, new code, lap and reconnecting only. The
 * verdict animations belong to the scanner.
 *
 * `createLiveCodeMotion` is one self-contained function: the door embeds its `toString()`, so it
 * names nothing outside itself. Time, randomness, reduced motion and visibility come in through
 * `env`, so tests never read the wall clock.
 */

export interface LiveCodeMotionEnv {
  /** Seed of the first mark; each attached mark takes the next one. Default: random. */
  seed?: number;
  timer?: { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
  /** True while the user asks for reduced motion. */
  reduced?: () => boolean;
  /** Calls back when the reduced-motion preference changes; returns the unsubscribe. */
  watchReduced?: (cb: () => void) => () => void;
  /** Calls back with whether the mark is on screen; returns the unsubscribe. */
  observe?: (svg: Element, cb: (visible: boolean) => void) => () => void;
}

export interface LiveCodeMotionHandle {
  /** A new code arrived: pops come sooner and the ring laps fast for a moment. */
  fresh: () => void;
  dispose: () => void;
}

/* istanbul ignore next */
export function createLiveCodeMotion(env: LiveCodeMotionEnv = {}) {
  const SPEC = {
    gap: [250, 1000],
    dur: 450,
    vary: 0.2,
    out: 0.3,
    soon: [0, 300],
    lap: 4000,
    fresh: 1350,
    freshFor: 900,
    // reconnecting: n dashes, lengths in % of the track, gaps of at least `gap` %
    rc: {
      n: 4,
      pose: [12, 6, 16, 9],
      range: [4, 18],
      gap: 9,
      step: [500, 1400],
      steps: 8,
      lap: 3000,
    },
  };
  const E = {
    out: 'cubic-bezier(.2,0,0,1)',
    in: 'cubic-bezier(.4,0,1,1)',
    spring: 'cubic-bezier(.34,1.56,.64,1)',
    breath: 'cubic-bezier(.45,0,.55,1)',
  };
  const timer = env.timer || {
    set: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clear: (h: unknown) => clearTimeout(h as number),
  };
  const query = () =>
    typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const reduced =
    env.reduced ||
    (() => {
      const q = query();
      return !!q && q.matches;
    });
  const watchReduced =
    env.watchReduced ||
    ((cb: () => void) => {
      const q = query();
      if (!q || !q.addEventListener) return () => {};
      q.addEventListener('change', cb);
      return () => q.removeEventListener('change', cb);
    });
  const observe =
    env.observe ||
    ((svg: Element, cb: (visible: boolean) => void) => {
      if (typeof IntersectionObserver !== 'function') return () => {};
      const io = new IntersectionObserver((es) => {
        const last = es[es.length - 1];
        if (last) cb(last.isIntersecting);
      });
      io.observe(svg);
      return () => io.disconnect();
    });

  let seed = env.seed === undefined ? Math.floor(Math.random() * 4294967296) : Math.floor(env.seed);
  // mulberry32: small, fast, good enough for motion
  const prng = (start: number) => {
    let a = start | 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const between = (r: () => number, range: number[]) =>
    Math.round((range[0] as number) + r() * ((range[1] as number) - (range[0] as number)));
  const r3 = (v: number) => Math.round(v * 1000) / 1000;

  /** Lengths of the four dashes for each step: the pose first and last, never closer than `gap`. */
  const lengths = (r: () => number) => {
    const { n, pose, range, gap, steps } = SPEC.rc;
    const rows: number[][] = [pose.slice()];
    for (let i = 1; i < steps; i++) {
      const row = Array.from({ length: n }, () =>
        r3((range[0] as number) + r() * ((range[1] as number) - (range[0] as number))),
      );
      for (let pass = 0; pass < 8; pass++) {
        for (let j = 0; j < n; j++) {
          const k = (j + 1) % n;
          while (((row[j] as number) + (row[k] as number)) / 2 > 25 - gap) {
            const big = (row[j] as number) >= (row[k] as number) ? j : k;
            row[big] = Math.max(range[0] as number, r3((row[big] as number) - 0.5));
          }
        }
      }
      rows.push(row);
    }
    rows.push(pose.slice());
    return rows;
  };

  const attach = (svg: SVGElement): LiveCodeMotionHandle => {
    const r = prng(seed++);
    const mods = (): SVGElement[] => {
      const m = [...svg.querySelectorAll<SVGElement>('.lc-m')];
      return m.length ? m : [...svg.querySelectorAll<SVGElement>('rect.lc-core')];
    };
    const mode = (): string =>
      svg.classList.contains('lc-rc')
        ? 'rc'
        : svg.classList.contains('lc-closed') || svg.classList.contains('lc-ok')
          ? 'still'
          : 'open';
    const beat = (svg.getAttribute('data-beat') || '').split(',').filter(Boolean);
    const clocks = new Map<SVGElement, unknown>();
    const anims: Animation[] = [];
    let visible = true;
    let dead = false;
    let out = 0;
    let fastTimer: unknown = null;

    const popKeys = (m: SVGElement, lone: boolean): Keyframe[] => {
      const rest = m.getAttribute('fill') || getComputedStyle(m).fill;
      const c = beat.length ? (beat[Math.floor(r() * beat.length)] as string) : rest;
      return lone
        ? [
            { transform: 'scale(1)', fill: rest, easing: E.spring },
            { transform: 'scale(1.3)', fill: c, offset: 0.4, easing: E.out },
            { transform: 'scale(1)', fill: c, offset: 0.75 },
            { transform: 'scale(1)', fill: rest },
          ]
        : [
            { transform: 'scale(1)', fill: rest, easing: E.in },
            { transform: 'scale(.3)', fill: c, offset: 0.14, easing: E.spring },
            { transform: 'scale(1.3)', fill: c, offset: 0.5, easing: E.out },
            { transform: 'scale(1)', fill: c, offset: 0.75 },
            { transform: 'scale(1)', fill: rest },
          ];
    };
    const at = (m: SVGElement, ms: number) => {
      timer.clear(clocks.get(m));
      clocks.set(
        m,
        timer.set(() => tick(m), ms),
      );
    };
    // Each module runs its own clock. At most half are in the out half of a pop at once; a blocked
    // module draws a fresh gap instead of waiting its turn.
    const tick = (m: SVGElement) => {
      if (dead || reduced() || mode() !== 'open') return void clocks.delete(m);
      const all = mods();
      const cap = Math.max(1, Math.floor(all.length / 2));
      if (!visible || (all.length > 1 && out >= cap)) return at(m, between(r, SPEC.gap));
      const dur = Math.round(SPEC.dur * (1 - SPEC.vary + r() * 2 * SPEC.vary));
      if (all.length > 1) {
        out++;
        timer.set(() => {
          out--;
        }, dur * SPEC.out);
      }
      if (typeof m.animate === 'function')
        m.animate(popKeys(m, all.length === 1), { duration: dur });
      at(m, dur + between(r, SPEC.gap));
    };

    const lapAnim = (): Animation | undefined => {
      const host = svg.closest('[data-lc-run]');
      if (!host || typeof host.getAnimations !== 'function') return undefined;
      return host.getAnimations().find((a) => (a as CSSAnimation).animationName === 'lc-lap');
    };

    // Reconnecting: the dashes drift round the track, each length easing on its own track.
    const startRc = () => {
      if (anims.length) return;
      const segs = [...svg.querySelectorAll<SVGElement>('.lc-ring .lc-seg')];
      const { n, lap, step, steps } = SPEC.rc;
      const lens = lengths(r);
      const ts = [0];
      for (let i = 0; i < steps; i++) ts.push((ts[i] as number) + between(r, step));
      const T = ts[steps] as number;
      segs.forEach((p, j) => {
        if (typeof p.animate !== 'function') return;
        const head =
          parseFloat((p.getAttribute('stroke-dasharray') || '').split(' ')[0] || '0') || 0;
        const o = (parseFloat(p.getAttribute('stroke-dashoffset') || '0') || 0) - head / 2;
        anims.push(
          p.animate(
            [{ strokeDashoffset: `${r3(o)}px` }, { strokeDashoffset: `${r3(o - 100)}px` }],
            { duration: lap, iterations: Infinity, easing: 'linear' },
          ),
        );
        if (segs.length !== n) return;
        const opt = { duration: T, iterations: Infinity };
        anims.push(
          p.animate(
            lens.map((row, i) => ({
              strokeDasharray: `${row[j]} ${r3(100 - (row[j] as number))}`,
              offset: (ts[i] as number) / T,
              easing: E.breath,
            })),
            opt,
          ),
          p.animate(
            lens.map((row, i) => ({
              strokeDashoffset: `${r3((row[j] as number) / 2)}px`,
              offset: (ts[i] as number) / T,
              easing: E.breath,
            })),
            { ...opt, composite: 'add' },
          ),
        );
      });
      if (!visible) for (const a of anims) a.pause();
    };
    const stopRc = () => {
      for (const a of anims) a.cancel();
      anims.length = 0;
    };

    const start = () => {
      if (dead || reduced()) return;
      const m = mode();
      if (m === 'rc') return startRc();
      if (m !== 'open') return;
      for (const el of mods()) if (!clocks.has(el)) at(el, between(r, SPEC.gap));
    };
    const stop = () => {
      for (const h of clocks.values()) timer.clear(h);
      clocks.clear();
      stopRc();
    };
    const sync = () => {
      stop();
      start();
    };

    const unwatch = watchReduced(sync);
    const unobserve = observe(svg, (v) => {
      visible = v;
      for (const a of anims) {
        if (v) a.play();
        else a.pause();
      }
    });
    start();

    return {
      fresh: () => {
        if (dead || reduced() || mode() !== 'open') return;
        for (const el of mods()) at(el, between(r, SPEC.soon));
        const a = lapAnim();
        if (!a) return;
        const timing = a.effect && a.effect.getComputedTiming();
        const ms = timing && typeof timing.duration === 'number' ? timing.duration : SPEC.lap;
        const fast = ms / SPEC.fresh;
        a.playbackRate = fast;
        timer.clear(fastTimer);
        fastTimer = timer.set(() => {
          if (a.playbackRate === fast) a.playbackRate = 1;
        }, SPEC.freshFor);
      },
      dispose: () => {
        dead = true;
        stop();
        timer.clear(fastTimer);
        unwatch();
        unobserve();
      },
    };
  };

  return { spec: SPEC, attach, lengths: (s: number) => lengths(prng(s)) };
}

/** The shared instance of the web app. */
let shared: ReturnType<typeof createLiveCodeMotion> | null = null;
export function liveCodeMotion(): ReturnType<typeof createLiveCodeMotion> {
  shared ??= createLiveCodeMotion();
  return shared;
}
