import { loadRig } from '../scene-rig/load-rig.ts';
import type { SceneSlug } from './scene-map.ts';
import type { SceneApi } from './types.ts';

const IMPORTS: Record<SceneSlug, () => Promise<unknown>> = {
  'not-found': () => import('../../../../assets/error-scenes/scenes/not-found.js'),
  'sign-in': () => import('../../../../assets/error-scenes/scenes/sign-in.js'),
  'not-allowed': () => import('../../../../assets/error-scenes/scenes/not-allowed.js'),
  'our-fault': () => import('../../../../assets/error-scenes/scenes/our-fault.js'),
  'not-built': () => import('../../../../assets/error-scenes/scenes/not-built.js'),
  'bad-gateway': () => import('../../../../assets/error-scenes/scenes/bad-gateway.js'),
  'back-soon': () => import('../../../../assets/error-scenes/scenes/back-soon.js'),
  'gateway-timeout': () => import('../../../../assets/error-scenes/scenes/gateway-timeout.js'),
  'too-many': () => import('../../../../assets/error-scenes/scenes/too-many.js'),
  offline: () => import('../../../../assets/error-scenes/scenes/offline.js'),
  gone: () => import('../../../../assets/error-scenes/scenes/gone.js'),
  'stale-app': () => import('../../../../assets/error-scenes/scenes/stale-app.js'),
};

/** What loadScene needs from the bundler; tests pass fakes. */
export interface SceneImporters {
  rig: () => Promise<unknown>;
  scene: (slug: SceneSlug) => Promise<unknown>;
}

export const importers: SceneImporters = {
  rig: loadRig,
  scene: (slug) => IMPORTS[slug](),
};

/** The rig once, then the scene's own chunk. A scene registers itself; it is read back by slug. */
export async function loadScene(
  slug: SceneSlug,
  from: SceneImporters = importers,
): Promise<SceneApi> {
  await from.rig();
  await from.scene(slug);
  const api = globalThis.ErrorScenes?.[slug];
  if (!api) throw new Error(`error scene ${slug} did not register`);
  return api;
}
