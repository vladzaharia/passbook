import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../scene-rig/rig.ts';
import '../scene-rig/screen-rig.ts';
import { loadSurface, screenImporters } from './load.ts';
import { SCREEN_SCENES_MAP, slugsFor } from './scene-map.ts';
import type {
  RigScreenHandle,
  RigScreenMountOptions,
  RigScreenSceneApi,
  ScreenCue,
  ScreenKeep,
  ScreenSurface,
} from './types.ts';

// Every screen scene, mounted through the real rig on an injected clock, then destroyed.
const KEEPS: Record<ScreenSurface, ScreenKeep[]> = {
  marquee: [
    { kind: 'words', x: 40, y: 80, w: 400, h: 120 },
    { kind: 'foot', x: 0, y: 560, w: 800, h: 40 },
  ],
  lobby: [
    { kind: 'words', x: 40, y: 80, w: 400, h: 120 },
    { kind: 'actions', x: 40, y: 520, w: 400, h: 60 },
  ],
};
const REACT_CUES: (ScreenCue | 'checking' | 'handoff')[] = [
  'rest',
  'welcome',
  'partial',
  'goodbye',
  'desk',
  'checking',
  'offline',
  'sleep',
  'handoff',
];
const G = globalThis as unknown as { ErrorScenes: Record<string, RigScreenSceneApi> };

let time = 0;
let ids = 0;
const frames = new Map<number, (now: number) => void>();
const clock = {
  now: () => time,
  raf: (fn: (now: number) => void) => {
    frames.set(++ids, fn);
    return ids;
  },
  caf: (id: number) => void frames.delete(id),
};
function advance(ms: number) {
  for (const end = time + ms; time < end; ) {
    time += 16;
    const due = [...frames.values()];
    frames.clear();
    for (const fn of due) fn(time);
  }
}
const nodes = (el: Element) => el.querySelectorAll('*').length;
const counts: string[] = [];

function opts(
  surface: ScreenSurface,
  extra: Partial<RigScreenMountOptions>,
): RigScreenMountOptions {
  return {
    theme: 'dark',
    reduced: false,
    seed: 3,
    level: 'lively',
    keeps: KEEPS[surface],
    sw: 2,
    ...clock,
    ...extra,
  };
}

const surfaces = Object.entries(SCREEN_SCENES_MAP) as [
  ScreenSurface,
  (typeof SCREEN_SCENES_MAP)[ScreenSurface],
][];
const cases = surfaces.flatMap(([surface, scenes]) =>
  slugsFor(scenes).map((slug) => ({
    surface,
    slug,
    react: slug === scenes.react,
    help: slug === scenes.help,
  })),
);

beforeAll(async () => {
  for (const [surface] of surfaces) await loadSurface(surface, screenImporters);
});
// jsdom has no canvas: a 2d context that accepts every call.
const context2d = new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true });
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context2d as never);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('screen scenes', () => {
  it.each(cases)(
    '$slug mounts, plays its cues and leaves nothing behind',
    ({ surface, slug, react, help }) => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const added = vi.spyOn(window, 'addEventListener');
      const removed = vi.spyOn(window, 'removeEventListener');
      const api = G.ErrorScenes[slug] as RigScreenSceneApi;
      expect(api.def.rest).toBeGreaterThan(0);
      const cues = react ? REACT_CUES : help ? (['desk'] as const) : ([undefined] as const);
      // The help story plays on the big stage (grows at once here) and on the seat.
      const stages = help ? (['big', 'seat'] as const) : (['big'] as const);
      for (const cue of cues) {
        for (const stage of stages)
          for (const reduced of [false, true]) {
            const el = document.createElement('div');
            document.body.appendChild(el);
            const h: RigScreenHandle = api.mount(
              el,
              opts(surface, {
                cue,
                reduced,
                at: 0,
                story: help ? 1 : undefined,
                ...(help && stage === 'seat' ? { stage: 'seat' } : help ? { grow: 0 } : {}),
              }),
            );
            advance(reduced ? 200 : 9000);
            if (!reduced && cue === cues[0] && !counts.some((c) => c.startsWith(`${slug} `))) {
              counts.push(`${slug} ${nodes(el)}`);
            }
            h.setKeeps([{ kind: 'words', x: 20, y: 40, w: 300, h: 100 }]);
            advance(300);
            h.pause(true);
            h.pause(false);
            h.calm(true);
            h.blink(false);
            advance(600);
            h.destroy();
            expect(frames.size).toBe(0);
            expect(el.querySelectorAll('*').length).toBe(0);
            el.remove();
          }
      }
      expect(errors).not.toHaveBeenCalled();
      expect(removed.mock.calls.length).toBe(added.mock.calls.length);
    },
  );

  it('reports node counts', () => {
    process.stdout.write(`screen scene nodes at 9 s: ${counts.join(', ')}\n`);
    expect(counts.length).toBeGreaterThan(0);
  });
});
