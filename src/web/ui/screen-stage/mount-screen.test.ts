import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOOP_CAP_MS } from './budget.ts';
import { mountScreenStage, type ScreenStageOptions } from './mount-screen.ts';
import type { RigScreenMountOptions, RigScreenSceneApi, ScreenKeep } from './types.ts';

interface Made {
  slug: string;
  opts: RigScreenMountOptions;
  paused: boolean | null;
  destroyed: boolean;
  blink: boolean | null;
  keeps: readonly ScreenKeep[] | null;
  root: HTMLElement;
}

function rig(throwOn?: string) {
  const made: Made[] = [];
  const api = (slug: string): RigScreenSceneApi => ({
    def: { rest: 1000 },
    mount(el, opts) {
      if (slug === throwOn) throw new Error('boom');
      const root = document.createElement('div');
      root.className = 'es';
      el.appendChild(root);
      const m: Made = {
        slug,
        opts,
        paused: null,
        destroyed: false,
        blink: null,
        keeps: null,
        root,
      };
      made.push(m);
      return {
        destroy: () => {
          m.destroyed = true;
          root.remove();
        },
        pause: (hold) => {
          m.paused = hold;
        },
        calm: () => {},
        busy: () => false,
        pose: () => ({ s: 1 }),
        blink: (on) => {
          m.blink = on;
        },
        setKeeps: (keeps) => {
          m.keeps = keeps;
        },
      };
    },
  });
  const apis = Object.fromEntries(['r1', 'r2', 'react', 'help'].map((s) => [s, api(s)]));
  return { made, apis, last: () => made[made.length - 1] as Made };
}

function setup(over: Partial<ScreenStageOptions> = {}, throwOn?: string) {
  let t = 0;
  let frames: ((now: number) => void)[] = [];
  let ids = 0;
  const timers: { id: number; at: number; fn: () => void }[] = [];
  const vis = Object.assign(new EventTarget(), { hidden: false });
  const r = rig(throwOn);
  const onReport = vi.fn();
  const el = document.createElement('div');
  const stage = mountScreenStage(el, {
    surface: 'lobby',
    scenes: { rest: ['r1', 'r2'], react: 'react', help: 'help' },
    apis: r.apis,
    level: 'lively',
    theme: 'dark',
    reduced: false,
    seed: 3,
    visibility: vis as never,
    onReport,
    now: () => t,
    raf: (fn) => frames.push(fn),
    caf: () => {
      frames = [];
    },
    setTimer: (fn, ms) => {
      timers.push({ id: ++ids, at: t + ms, fn });
      return ids;
    },
    clearTimer: (id) => {
      const i = timers.findIndex((q) => q.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    ...over,
  });
  const advance = (ms: number) => {
    for (const end = t + ms; t < end; ) {
      t += 16;
      for (const fn of frames.splice(0)) fn(t);
      for (const q of timers.filter((x) => x.at <= t)) {
        timers.splice(timers.indexOf(q), 1);
        q.fn();
      }
    }
  };
  const setHidden = (hidden: boolean) => {
    vis.hidden = hidden;
    vis.dispatchEvent(new Event('visibilitychange'));
  };
  return { stage, el, ...r, onReport, advance, setHidden, frames: () => frames.length };
}

afterEach(() => vi.restoreAllMocks());

describe('mountScreenStage', () => {
  it('rests on the held pose, then plays a bout after 4 s and returns to the pose after 45 s', () => {
    const s = setup();
    s.stage.cue('rest');
    expect(s.last()).toMatchObject({ slug: 'react', opts: { cue: 'rest', at: 1020 } });
    s.advance(500);
    expect(s.last().paused).toBe(true);
    s.advance(3600);
    expect(['r1', 'r2']).toContain(s.last().slug);
    expect(s.last().opts).toMatchObject({ at: 0, enter: true });
    s.advance(46_000);
    expect(s.last()).toMatchObject({ slug: 'react', opts: { cue: 'rest' } });
    expect(s.el.querySelectorAll('.es')).toHaveLength(1);
    expect(s.onReport).toHaveBeenCalledWith('live');
  });

  it('plays a reaction from the top, and cuts to the pose on a rapid scan within 4 s', () => {
    const s = setup();
    s.stage.cue('welcome', { tone: 'ok' });
    expect(s.last()).toMatchObject({ slug: 'react', opts: { cue: 'welcome', at: 0, tone: 'ok' } });
    s.advance(1000);
    s.stage.cue('goodbye');
    expect(s.last()).toMatchObject({ slug: 'react', opts: { cue: 'goodbye', at: 1020 } });
    s.advance(500);
    expect(s.last().paused).toBe(true);
  });

  it('sends a warn or stop partial to the desk: seat while raising, big with a grow when on the way', () => {
    const s = setup();
    s.stage.cue('partial', { tone: 'warn', help: { phase: 'raising' } });
    expect(s.last()).toMatchObject({ slug: 'help', opts: { cue: 'desk', stage: 'seat' } });
    s.stage.cue('desk', { help: { phase: 'onway', handoffEndMs: 900 } });
    expect(s.last()).toMatchObject({ slug: 'help', opts: { grow: 900 } });
    expect(s.last().opts.stage).toBeUndefined();
    s.stage.cue('desk', { help: { phase: 'nobody' } });
    expect(s.last().slug).toBe('react');
  });

  it('holds the frame on pause and plays on resume', () => {
    const s = setup();
    s.stage.cue('welcome');
    s.stage.pause();
    expect(s.last().paused).toBe(true);
    s.stage.resume();
    expect(s.last().paused).toBe(false);
  });

  it('pauses when hidden, destroys after 60 s, and remounts the last cue when shown', () => {
    const s = setup();
    s.stage.cue('offline');
    s.setHidden(true);
    expect(s.last().paused).toBe(true);
    s.advance(60_100);
    expect(s.last().destroyed).toBe(true);
    s.setHidden(false);
    expect(s.last()).toMatchObject({ slug: 'react', destroyed: false, opts: { cue: 'offline' } });
  });

  it('breathes in sleep on Marquee and shows stills under reduced motion', () => {
    const s = setup({ surface: 'marquee' });
    s.stage.cue('sleep');
    expect(s.last().opts).toMatchObject({ cue: 'sleep', breathe: true, reduced: false });
    const r = setup({ reduced: true });
    r.stage.cue('sleep');
    expect(r.last().opts).toMatchObject({ cue: 'sleep', reduced: true, breathe: false });
  });

  it('falls back to stills with a code when a scene throws, and ignores later cues', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = setup({}, 'react');
    s.stage.cue('welcome');
    expect(error).toHaveBeenCalledWith('screen_stage.mount_failed', {
      surface: 'lobby',
      slug: 'react',
    });
    expect(s.onReport).toHaveBeenLastCalledWith('still');
    s.stage.cue('goodbye');
    expect(s.made).toHaveLength(0);
  });

  it('drops to stills when the level goes off', () => {
    const s = setup();
    s.stage.cue('welcome');
    s.stage.setLevel('off');
    expect(s.last().destroyed).toBe(true);
    expect(s.el.querySelectorAll('.es')).toHaveLength(0);
    expect(s.onReport).toHaveBeenLastCalledWith('off');
  });

  it('holds sleep after the loop cap: blinks off, the breathing pose, and no frames', () => {
    const s = setup({ surface: 'marquee' });
    s.stage.cue('sleep');
    s.advance(1000);
    expect(s.frames()).toBe(1);
    s.advance(LOOP_CAP_MS + 1000);
    expect(s.last()).toMatchObject({ paused: true, blink: false });
    expect(s.last().root.classList.contains('doze')).toBe(true);
    expect(s.frames()).toBe(0);
    s.advance(60_000);
    expect(s.frames()).toBe(0);
    expect(s.made).toHaveLength(1);
  });

  it('holds a reaction pose without frames, and wakes for the next cue', () => {
    const s = setup();
    s.stage.cue('welcome');
    s.advance(1000);
    s.stage.cue('goodbye');
    s.advance(600);
    expect(s.last().paused).toBe(true);
    expect(s.frames()).toBe(0);
    s.advance(4000);
    s.stage.cue('welcome', { id: 2 });
    expect(s.frames()).toBe(1);
  });

  it('passes new keeps to the scene, and the keeps of a cue to the next mount', () => {
    const s = setup();
    const keeps = [{ kind: 'words' as const, x: 0, y: 0, w: 5, h: 5 }];
    s.stage.cue('welcome');
    s.stage.setKeeps(keeps);
    expect(s.last().keeps).toBe(keeps);
    const moved = [{ ...keeps[0], y: 9 }] as ScreenKeep[];
    s.stage.cue('goodbye', { keeps: moved });
    expect(s.last().opts.keeps).toBe(moved);
  });
});
