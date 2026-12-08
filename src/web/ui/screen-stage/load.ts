import { loadRig } from '../scene-rig/load-rig.ts';
import { SCREEN_SCENES_MAP, type SurfaceScenes, slugsFor } from './scene-map.ts';
import type { RigScreenSceneApi, ScreenSurface } from './types.ts';

/**
 * One literal import per slug, so each scene is its own chunk. SS2 adds entries such as
 * `'screen-mq-react': () => import('../../../../assets/screen-scenes/screen-mq-react.js')`.
 */
const IMPORTS: Record<string, () => Promise<unknown>> = {};

/** What loading needs from the bundler; tests pass fakes. */
export interface ScreenSceneImporters {
  rig: () => Promise<unknown>;
  scene: (slug: string) => Promise<unknown>;
}

/** The shared rig, then the screen-only hooks and props (`screen-rig.ts`), which error pages never load. */
const loadScreenRig = () => loadRig().then(() => import('../scene-rig/screen-rig.ts'));

export const screenImporters: ScreenSceneImporters = {
  rig: loadScreenRig,
  scene: (slug) => {
    const load = IMPORTS[slug];
    return load ? load() : Promise.reject(new Error(`screen scene ${slug} has no chunk`));
  },
};

export interface LoadedSurface {
  scenes: SurfaceScenes;
  apis: Record<string, RigScreenSceneApi>;
}

/**
 * The rig, then each of the surface's scenes, one import at a time with `between` awaited before
 * each (the slot waits for an idle callback there). A scene registers itself and is read back by slug.
 */
export async function loadSurface(
  surface: ScreenSurface,
  from: ScreenSceneImporters = screenImporters,
  between: () => Promise<void> = () => Promise.resolve(),
  scenes: SurfaceScenes = SCREEN_SCENES_MAP[surface],
): Promise<LoadedSurface> {
  await from.rig();
  const apis: Record<string, RigScreenSceneApi> = {};
  for (const slug of slugsFor(scenes)) {
    await between();
    await from.scene(slug);
    const api = globalThis.ErrorScenes?.[slug];
    if (!api) throw new Error(`screen scene ${slug} did not register`);
    apis[slug] = api as unknown as RigScreenSceneApi;
  }
  return { scenes, apis };
}

/** Why the stage fell back to stills: the chunk did not arrive, or it did not register. */
export function classifyLoadFailure(err: unknown): 'chunk_failed' | 'not_registered' {
  return err instanceof Error && err.message.endsWith('did not register')
    ? 'not_registered'
    : 'chunk_failed';
}
