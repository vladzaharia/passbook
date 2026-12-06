import { afterEach, describe, expect, it, vi } from 'vitest';
import { installChunkReload } from '../../lib/chunk-reload.ts';
import { prefetchOfflineCard } from './prefetch.ts';

const run = (fn: () => void) => fn();

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('prefetchOfflineCard', () => {
  it('loads the rig and the offline scene and warms the still, at idle', async () => {
    const rig = vi.fn(async () => {});
    const scene = vi.fn(async () => {});
    const pages = vi.fn(async () => {});
    const image = vi.fn();
    let later: (() => void) | undefined;
    globalThis.ErrorScenes = { offline: {} } as never;
    prefetchOfflineCard({
      idle: (fn) => {
        later = fn;
      },
      importers: { rig, scene },
      pages,
      image,
      reduced: false,
      saveData: false,
      dark: true,
      wide: false,
    });
    expect(rig).not.toHaveBeenCalled();
    later?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(pages).toHaveBeenCalledTimes(1);
    expect(rig).toHaveBeenCalledTimes(1);
    expect(scene).toHaveBeenCalledWith('offline');
    expect(image).toHaveBeenCalledWith('/error-stills/offline-dark-narrow.png');
  });

  it('under reduced motion warms the still only', () => {
    const rig = vi.fn(async () => {});
    const image = vi.fn();
    prefetchOfflineCard({
      idle: run,
      importers: { rig, scene: async () => {} },
      pages: async () => {},
      image,
      reduced: true,
      saveData: false,
      dark: false,
      wide: true,
    });
    expect(rig).not.toHaveBeenCalled();
    expect(image).toHaveBeenCalledWith('/error-stills/offline-light-wide.png');
  });

  it('does nothing under Save-Data', () => {
    const image = vi.fn();
    prefetchOfflineCard({ idle: run, image, saveData: true });
    expect(image).not.toHaveBeenCalled();
  });

  it('does nothing when the browser asks for reduced data', () => {
    const image = vi.fn();
    const pages = vi.fn(async () => {});
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduced-data') }));
    prefetchOfflineCard({ idle: run, image, pages });
    expect(image).not.toHaveBeenCalled();
    expect(pages).not.toHaveBeenCalled();
  });

  it('takes the theme from data-theme before the OS scheme', () => {
    const image = vi.fn();
    document.documentElement.dataset.theme = 'dark';
    prefetchOfflineCard({
      idle: run,
      image,
      saveData: false,
      wide: false,
      reduced: true,
      pages: async () => {},
    });
    delete document.documentElement.dataset.theme;
    expect(image).toHaveBeenCalledWith('/error-stills/offline-dark-narrow.png');
  });

  it('a failed prefetch logs a stable code and never reloads the page', async () => {
    installChunkReload();
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ reload } as unknown as Location);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    prefetchOfflineCard({
      idle: run,
      image: vi.fn(),
      saveData: false,
      reduced: true,
      pages: async () => {
        window.dispatchEvent(new Event('vite:preloadError'));
        throw new Error('Failed to fetch dynamically imported module');
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(reload).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('prefetch.offline_failed', expect.any(String));
  });
});
