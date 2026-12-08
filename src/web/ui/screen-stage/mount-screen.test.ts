import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountScreenStage, type ScreenStageOptions } from './mount-screen.ts';
import type { RigScreenMountOptions, RigScreenSceneApi } from './types.ts';

interface Made {
  slug: string;
  opts: RigScreenMountOptions;
  paused: boolean | null;
  destroyed: boolean;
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
      const m: Made = { slug, opts, paused: null, destroyed: false };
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
      };
    },
  });
  const apis = Object.fromEntries(['r1', 'r2', 'react', 'help'].map((s) => [s, api(s)]));
  return { made, apis, last: () => made[made.length - 1] as Made };
}

function setup(over: Partial<ScreenStageOptions> = {}, throwOn?: string) {
  let t = 0;
  let frames: ((now: number) => void)[] = [];
  const timers: { at: number; fn: () => void }[] = [];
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
    setTimer: (fn, ms) => timers.push({ at: t + ms, fn }),
    clearTimer: () => void timers.splice(0),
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
  return { stage, el, ...r, onReport, advance, setHidden };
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
    expect(s.onReport).toHaveBeenLastCalledWith('still');
  });
});
