import { loadScene, type SceneImporters } from './load.ts';

export interface PrefetchDeps {
  idle?: (fn: () => void) => unknown;
  importers?: SceneImporters;
  /** Warms an image into the HTTP cache. */
  image?: (url: string) => void;
  reduced?: boolean;
  saveData?: boolean;
  dark?: boolean;
  wide?: boolean;
}

const warm = (url: string) => {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
};

const media = (q: string) =>
  typeof window.matchMedia === 'function' && window.matchMedia(q).matches;

/**
 * At idle after boot, fetches what the offline card needs so it is on this device when the network
 * is gone: the rig, the props and the `offline` scene (one chunk each) and the still for this
 * theme and width. Reduced motion skips the scene (only the still shows); Save-Data skips both.
 * A failure is silent: the inline still is the fallback.
 */
export function prefetchOfflineCard(deps: PrefetchDeps = {}): void {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (deps.saveData ?? nav.connection?.saveData) return;
  const idle =
    deps.idle ??
    ((fn: () => void) =>
      typeof requestIdleCallback === 'function' ? requestIdleCallback(fn) : setTimeout(fn, 2000));
  idle(() => {
    const theme = (deps.dark ?? media('(prefers-color-scheme: dark)')) ? 'dark' : 'light';
    const size = (deps.wide ?? media('(min-width: 900px)')) ? 'wide' : 'narrow';
    (deps.image ?? warm)(`/error-stills/offline-${theme}-${size}.png`);
    if (deps.reduced ?? media('(prefers-reduced-motion: reduce)')) return;
    loadScene('offline', deps.importers).catch(() => {});
  });
}
