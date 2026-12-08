import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../scene-rig/rig.ts';
import '../scene-rig/screen-rig.ts';
import { mountScreenStage, stageGuardKey } from './mount-screen.ts';
import type {
  RigScreenHandle,
  RigScreenMountOptions,
  RigScreenSceneApi,
  ScreenKeep,
} from './types.ts';

// The real rig, screen-ext.js and props-screen.js through mountScreenStage; only the clock is virtual.
interface Built {
  keeps: readonly ScreenKeep[];
  buddy: { calm: boolean };
}
interface Def {
  rest: number;
  still: number;
  gap: [number, number];
  build(ctx: { buddy(o: object): Built['buddy']; L: { keeps: readonly ScreenKeep[] } }): object;
}
const G = globalThis as unknown as {
  ErrorStage: { scene(slug: string, def: Def): void; screen?: unknown };
  ErrorScenes: Record<string, RigScreenSceneApi>;
};

const builds: Built[] = [];
const handles: RigScreenHandle[] = [];
const opts: RigScreenMountOptions[] = [];
let time = 0;
let ids = 0;
const frames = new Map<number, (now: number) => void>();
const timers: { id: number; at: number; fn: () => void }[] = [];

function advance(ms: number) {
  for (const end = time + ms; time < end; ) {
    time += 16;
    const due = [...frames.values()];
    frames.clear();
    for (const fn of due) fn(time);
    for (const q of timers.filter((x) => x.at <= time)) {
      timers.splice(timers.indexOf(q), 1);
      q.fn();
    }
  }
}

let el: HTMLElement;
let stage: ReturnType<typeof mountScreenStage>;

beforeAll(() => {
  G.ErrorStage.scene('screen-test', {
    rest: 300,
    still: 320,
    // Wider than the pose blend, so busy() falls between gags as in the real scenes.
    gap: [600, 600],
    build(ctx) {
      const buddy = ctx.buddy({});
      builds.push({ keeps: ctx.L.keeps, buddy });
      return { pool: [{ name: 'hop', fn: () => 200 }] };
    },
  });
  const real = G.ErrorScenes['screen-test'] as RigScreenSceneApi;
  const api: RigScreenSceneApi = {
    def: real.def,
    mount(host, o) {
      opts.push(o);
      const h = real.mount(host, o);
      handles.push(h);
      return h;
    },
  };
  el = document.createElement('div');
  document.body.appendChild(el);
  stage = mountScreenStage(el, {
    surface: 'lobby',
    scenes: { rest: ['screen-test'], react: 'screen-test' },
    apis: { 'screen-test': api },
    level: 'lively',
    theme: 'dark',
    reduced: false,
    seed: 5,
    visibility: Object.assign(new EventTarget(), { hidden: false }) as never,
    now: () => time,
    raf: (fn) => {
      frames.set(++ids, fn);
      return ids;
    },
    caf: (id) => void frames.delete(id),
    setTimer: (fn, ms) => {
      timers.push({ id: ++ids, at: time + ms, fn });
      return ids;
    },
    clearTimer: (id) => {
      const i = timers.findIndex((q) => q.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
  });
});
afterAll(() => {
  stage.destroy();
  el.remove();
});

describe('mountScreenStage on the real rig', () => {
  it('registers screen-* scenes through screen-ext and lays out with the thick line', () => {
    expect(G.ErrorStage.screen).toBeTypeOf('function');
    stage.cue('welcome');
    const root = el.querySelector('.es');
    expect(root?.classList.contains('scr')).toBe(true);
    expect((root as HTMLElement).style.getPropertyValue('--sw')).toMatch(/px$/);
    expect(builds[0]?.buddy.calm).toBe(false);
  });

  it('plays gags (busy), calms, stops blinks, holds and stops asking for frames', () => {
    const h = handles[0] as RigScreenHandle;
    let busy = false;
    for (let i = 0; i < 80 && !busy; i++) {
      advance(16);
      busy = h.busy();
    }
    expect(busy).toBe(true);
    advance(12_000);
    expect(h.busy()).toBe(false);
    expect(builds.at(-1)?.buddy.calm).toBe(true);
    expect(frames.size).toBe(0);
    expect(h.pose()).toMatchObject({ s: expect.any(Number) });
  });

  it('carries the pose into the next mount and blends it out', () => {
    stage.cue('goodbye');
    expect(opts[1]?.carry).toMatchObject({ s: expect.any(Number) });
    const h = handles[1] as RigScreenHandle;
    expect(h.busy()).toBe(true);
    advance(400);
    expect(h.busy()).toBe(false);
  });

  it('lets a running gag play on through new keeps, then lays out again', () => {
    const h = handles[1] as RigScreenHandle;
    let busy = false;
    for (let i = 0; i < 200 && !busy; i++) {
      advance(16);
      busy = h.busy();
    }
    expect(busy).toBe(true);
    const n = builds.length;
    const keeps: ScreenKeep[] = [{ kind: 'words', x: 0, y: 0, w: 20, h: 20 }];
    stage.setKeeps(keeps);
    expect(builds.length).toBe(n);
    expect(h.busy()).toBe(true);
    for (let i = 0; i < 100 && builds.length === n; i++) advance(16);
    expect(builds.at(-1)?.keeps).toEqual(keeps);
    expect(h.busy()).toBe(false);
  });

  it('starts no gag once calm, and lays out again around new keeps', () => {
    const h = handles[1] as RigScreenHandle;
    h.calm(true);
    for (let i = 0; i < 60; i++) {
      advance(16);
      expect(h.busy()).toBe(false);
    }
    const keeps: ScreenKeep[] = [{ kind: 'words', x: 0, y: 0, w: 40, h: 40 }];
    stage.setKeeps(keeps);
    expect(builds.at(-1)?.keeps).toEqual(keeps);
  });

  it('pauses with no frame pending and plays on resume', () => {
    stage.pause();
    expect(frames.size).toBe(0);
    stage.resume();
    expect(frames.size).toBeGreaterThan(0);
  });
});

describe('stageGuardKey', () => {
  it('keys this build of the stage and the revision, without a query', () => {
    const one = stageGuardKey(1);
    expect(one).toMatch(/^screen-stage:[^:?/]+:1$/);
    expect(stageGuardKey(2)).not.toBe(one);
    expect(stageGuardKey(1)).toBe(one);
  });
});
