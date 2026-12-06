import { quietly } from '../../lib/chunk-reload.ts';
import { loadScene, type SceneImporters } from './load.ts';

export interface PrefetchDeps {
  idle?: (fn: () => void) => unknown;
  importers?: SceneImporters;
  /** Loads the error-pages chunk (the card itself). */
  pages?: () => Promise<unknown>;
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

function theme(): 'dark' | 'light' {
  const set = document.documentElement.dataset.theme;
  if (set === 'dark' || set === 'light') return set;
  return media('(prefers-color-scheme: dark)') ? 'dark' : 'light';
}

/**
 * At idle after boot, fetches what the offline card needs so it is on this device when the network
 * is gone: the error-pages chunk, the rig, the offline scene and the still for this theme and width.
 * Reduced motion skips the scene (only the still shows); Save-Data and reduced-data skip all of it.
 * A failure never reloads the page (`quietly`) and is logged with a stable code; the inline still
 * is the fallback.
 */
export function prefetchOfflineCard(deps: PrefetchDeps = {}): void {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (
    (deps.saveData ?? (nav.connection?.saveData || media('(prefers-reduced-data: reduce)'))) ===
    true
  )
    return;
  const idle =
    deps.idle ??
    ((fn: () => void) =>
      typeof requestIdleCallback === 'function' ? requestIdleCallback(fn) : setTimeout(fn, 2000));
  idle(() => {
    const dark = deps.dark === undefined ? theme() === 'dark' : deps.dark;
    const size = (deps.wide ?? media('(min-width: 900px)')) ? 'wide' : 'narrow';
    (deps.image ?? warm)(`/error-stills/offline-${dark ? 'dark' : 'light'}-${size}.png`);
    const reduced = deps.reduced ?? media('(prefers-reduced-motion: reduce)');
    const pages = deps.pages ?? (() => import('../layout/error-pages.tsx'));
    quietly(async () => {
      await pages();
      if (!reduced) await loadScene('offline', deps.importers);
    }).catch((error: unknown) => {
      // biome-ignore lint/suspicious/noConsole: no client logger; stable code for the browser console
      console.warn('prefetch.offline_failed', error instanceof Error ? error.message : '');
    });
  });
}
