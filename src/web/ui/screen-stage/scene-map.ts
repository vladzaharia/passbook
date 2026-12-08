import type { ScreenSurface } from './types.ts';

/** One surface's scenes: rest scenes rotate in a seeded order; `react` plays every reaction cue; `help` the desk story. */
export interface SurfaceScenes {
  rest: readonly string[];
  react?: string;
  help?: string;
}

/** Filled by SS2: slugs start with `screen-`, one file each under assets/screen-scenes/. */
export const SCREEN_SCENES_MAP: Record<ScreenSurface, SurfaceScenes> = {
  marquee: { rest: [] },
  lobby: { rest: [] },
};

/** Every slug a surface may mount, in preload order: rest scenes, then the reactions. */
export function slugsFor(scenes: SurfaceScenes): string[] {
  const out = [...scenes.rest];
  for (const s of [scenes.react, scenes.help]) if (s && !out.includes(s)) out.push(s);
  return out;
}
