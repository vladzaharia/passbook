import './screen-stage.css';
import {
  CHECK_CAP_MS,
  HELP_CAP_MS,
  HOLD_BLEND_MS,
  KEEP_GUARD_MS,
  LOOP_CAP_MS,
  LOOP_GAGS,
  OUT_MS,
  REACTION_QUIET_MS,
  REST_PLAY_MS,
  REST_STILL_MS,
} from './budget.ts';
import { createFrameGuard, guardKey } from './frame-guard.ts';
import { cutsBack, helpGrowAt, helpStageFor } from './help-stage.ts';
import { createStageClock, timerDeps, watchVisibility } from './stage-clock.ts';
import * as K from './stage-kit.ts';
import type { Mounted, ScreenStage, ScreenStageOptions } from './stage-options.ts';
import type * as T from './types.ts';

export { guardKey, readCap } from './frame-guard.ts';

/** This chunk's own file name: content-hashed in a build, stable in dev and tests. */
const BUILD = new URL(import.meta.url).pathname.split('/').pop() ?? '';

/** The frame guard's key for `revision` on this build of the stage. */
export const stageGuardKey = (revision: string | number): string => guardKey(BUILD, revision);
export type { ScreenStage, ScreenStageOptions } from './stage-options.ts';

/**
 * The board's stage (stage.js), one scene mounted at a time: rest bouts on a duty cycle, reactions
 * with a 4 s cut to the pose, the help story, busy, offline and sleep. Hidden pauses at once and
 * destroys after 60 s; a slow screen steps down to stills. A scene that throws leaves stills and a code.
 */
export function mountScreenStage(el: HTMLElement, o: ScreenStageOptions): ScreenStage {
  const vis = o.visibility ?? (typeof document === 'undefined' ? undefined : document);
  const map = o.scenes;
  const rng = K.prng((o.seed ?? 11) * 7919);
  const order = K.shuffle(map.rest, rng);
  let keeps = o.keeps ?? [];
  const bare = !!o.bare;
  let level: T.LiveLevel | 'off' = o.level;
  let [gt, n, oi, nextBout] = [0, 0, 0, 0];
  let [dead, still, paused, hidden, gone, cutNext] = [false, false, false, false, false, false];
  let lastReact = -1e9;
  const rewards = K.createRewards(rng);
  let cur: Mounted | null = null;
  let lastCue: [T.ScreenCue, T.CueOptions] | null = null;

  const guard = o.guard
    ? createFrameGuard({
        surface: o.surface,
        level: o.level,
        key: o.guard.key,
        storage: o.guard.storage,
        onLevel: (lv) => (lv === 'off' ? toStills('still') : stage.setLevel(lv)),
      })
    : null;
  const timer = timerDeps(o);
  const clock = createStageClock(
    { now: o.now, raf: o.raf, caf: o.caf, ...timer },
    (ts) => {
      guard?.sample(ts);
      return dead || still || paused || hidden;
    },
    (dt) => {
      gt += dt;
      if (gt < KEEP_GUARD_MS || !cur?.root) return;
      gt = 0;
      K.cullKeeps(cur.root, el, keeps);
    },
  );
  const after = clock.after;
  // Frames only while a scene moves: a held frame, a still or no scene dozes (timers, no frames, no guard, no cull).
  const run = () => {
    if (dead || still || paused || hidden) return;
    if (!cur || cur.held || o.reduced) return clock.doze();
    if (clock.run()) guard?.reset();
  };
  const lose = () => {
    cur?.h.destroy();
    cur = null;
  };
  const holdFrame = (mine: Mounted | null, breathe = false) => {
    if (!mine || cur !== mine) return;
    mine.held = true;
    mine.h.pause(true);
    if (breathe) mine.root?.classList.add('doze');
    run();
  };
  const settled = (slug?: string) => (slug ? (o.apis[slug]?.def.rest ?? 0) : 0) + 20;
  const gags = () => LOOP_GAGS[0] + Math.floor(rng() * (LOOP_GAGS[1] - LOOP_GAGS[0] + 1));

  function toStills(report: T.StageReport, code?: string, slug?: string) {
    if (code) K.stageError(code, o.surface, slug);
    still = true;
    clock.clear();
    clock.halt();
    lose();
    for (const root of el.querySelectorAll(':scope > .es')) root.remove();
    o.onReport?.(report);
  }

  function mount(slug: string | undefined, mo: Partial<T.RigScreenMountOptions>): Mounted | null {
    let carry = cur && !o.reduced ? cur.h.pose() : null;
    if (carry && cur?.slug === map.help && carry.s > 1.15 && cutsBack(o.surface, cutNext))
      carry = null;
    lose();
    const api = slug ? o.apis[slug] : undefined;
    if (!slug || !api || level === 'off') return null;
    try {
      const h = api.mount(el, {
        theme: o.theme,
        reduced: o.reduced,
        seed: (o.seed ?? 11) + n++,
        level,
        keeps,
        carry,
        ...(o.stroke ? { sw: o.stroke() } : {}),
        ...(o.now ? { now: o.now } : {}),
        ...(o.raf ? { raf: o.raf } : {}),
        ...(o.caf ? { caf: o.caf } : {}),
        ...mo,
      });
      const root = el.lastElementChild;
      if (mo.enter) root?.classList.add('enter');
      cur = { h, slug, root, held: false };
      o.onReport?.('live');
      run();
      return cur;
    } catch {
      toStills('still', 'mount_failed', slug);
      return null;
    }
  }

  function hold(
    cue: NonNullable<T.RigScreenMountOptions['cue']>,
    extra: Partial<T.RigScreenMountOptions> = {},
  ) {
    const mine = mount(map.react, { cue, at: settled(map.react), bare, ...extra });
    if (mine && !o.reduced) after(HOLD_BLEND_MS, () => holdFrame(mine));
  }

  function rest(co: T.CueOptions) {
    if (co.look) return hold('handoff', { look: co.look });
    if (o.reduced) {
      if (bare || !order.length) mount(map.react, { cue: 'rest', bare: true });
      else mount(order[oi % order.length], {});
      return;
    }
    hold('rest');
    if (bare || !order.length) return;
    after(Math.max(REACTION_QUIET_MS, nextBout - clock.time()), bout);
  }

  function bout() {
    const mine = mount(order[oi++ % order.length], { at: 0, enter: true });
    if (mine) after(REST_PLAY_MS, () => endBout(mine));
  }

  function endBout(mine: Mounted) {
    if (cur !== mine) return;
    mine.h.calm(true);
    const wait = () => {
      if (cur !== mine) return;
      if (mine.h.busy()) return void after(100, wait);
      mine.root?.classList.add('exit');
      after(OUT_MS, () => {
        if (cur !== mine) return;
        nextBout = clock.time() + REST_STILL_MS;
        rest({});
      });
    };
    wait();
  }

  const alive = (mine: Mounted) => () => cur === mine;
  const calmDown = (mine: Mounted | null, breathe = false) => {
    if (mine && cur === mine)
      K.calmThen(mine.h, alive(mine), after, () => holdFrame(mine, breathe));
  };
  const loopFor = (mine: Mounted | null, count: number, from: number) => {
    if (mine)
      K.countGags(mine.h, alive(mine), after, clock.time, { count, from }, () => calmDown(mine));
  };

  function react(name: T.ScreenCue, co: T.CueOptions) {
    const quiet = clock.time() - lastReact >= REACTION_QUIET_MS;
    lastReact = clock.time();
    const { flourish, gold } = rewards(clock.time(), quiet && level === 'lively' && !o.reduced);
    const help = co.help ?? { phase: 'onway' as const };
    if (name === 'desk' && !bare && map.help && o.apis[map.help] && help.phase !== 'nobody') {
      const big = helpStageFor(help, o.reduced) === 'big';
      const mine = mount(map.help, {
        cue: 'desk',
        at: 0,
        story: 1,
        ...(big ? { grow: helpGrowAt(help) } : { stage: 'seat' as const }),
      });
      if (!o.reduced) after(HELP_CAP_MS, () => calmDown(mine));
      return;
    }
    const plain = bare || level !== 'lively';
    if (!quiet || o.reduced)
      return hold(name, { bare: plain, ...(co.tone ? { tone: co.tone } : {}) });
    const mine = mount(map.react, {
      cue: name,
      at: 0,
      bare: plain,
      flourish: flourish ? 1 + Math.floor(rng() * 1000) : 0,
      gold: gold ? 1 : 0,
      ...(co.tone ? { tone: co.tone } : {}),
    });
    loopFor(mine, gags(), settled(map.react) - 20 + (flourish || gold ? 2400 : 200));
  }

  function cue(input: T.ScreenCue, co: T.CueOptions = {}) {
    if (dead) return;
    lastCue = [input, co];
    if (co.keeps) keeps = co.keeps;
    if (still || hidden) return;
    const name = input === 'partial' && (co.tone === 'warn' || co.tone === 'stop') ? 'desk' : input;
    clock.clear();
    cutNext = clock.time() - lastReact < REACTION_QUIET_MS;
    if (name === 'busy') {
      const mine = mount(map.react, {
        cue: 'checking',
        at: cutNext ? settled(map.react) : 0,
        bare,
      });
      if (mine && !o.reduced) after(CHECK_CAP_MS, () => holdFrame(mine));
    } else if (name === 'sleep' || name === 'offline') {
      const live = !o.reduced;
      const breathe = live && name === 'sleep' && o.surface === 'marquee';
      const mine = mount(map.react, {
        cue: name,
        reduced: !live,
        breathe,
        ...(live ? { at: 0 } : {}),
        bare,
      });
      // Sleep plays at most LOOP_CAP_MS, then holds its pose for the night (breathing in CSS on Marquee).
      if (live && name === 'offline') loopFor(mine, gags(), settled(map.react) + 180);
      else if (live) after(LOOP_CAP_MS, () => calmDown(mine, breathe));
    } else if (name === 'rest') rest(co);
    else react(name, co);
  }

  const unwatch = watchVisibility(vis, timer, {
    hide() {
      hidden = true;
      clock.halt();
      cur?.h.pause(true);
    },
    expire() {
      lose();
      gone = true;
    },
    show() {
      hidden = false;
      if (gone && lastCue) {
        gone = false;
        lastReact = clock.time();
        cue(...lastCue);
      } else if (cur && !cur.held && !paused) cur.h.pause(false);
      run();
    },
  });

  const stage: ScreenStage = {
    cue,
    pause() {
      paused = true;
      clock.halt();
      cur?.h.pause(true);
    },
    resume() {
      paused = false;
      if (cur && !cur.held && !hidden) cur.h.pause(false);
      run();
    },
    setLevel(next) {
      if (dead || still) return;
      if (next === 'off') return toStills('off');
      level = next;
    },
    setKeeps(next) {
      keeps = next;
      if (dead || still || !cur) return;
      cur.h.setKeeps(next);
      if (cur.root) K.cullKeeps(cur.root, el, keeps);
    },
    destroy() {
      dead = true;
      clock.halt();
      clock.clear();
      unwatch();
      lose();
    },
  };
  run();
  return stage;
}
