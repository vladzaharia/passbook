import { describe, expect, it, vi } from 'vitest';
import { prefetchOfflineCard } from './prefetch.ts';

const run = (fn: () => void) => fn();

describe('prefetchOfflineCard', () => {
  it('loads the rig and the offline scene and warms the still, at idle', async () => {
    const rig = vi.fn(async () => {});
    const scene = vi.fn(async () => {});
    const image = vi.fn();
    let later: (() => void) | undefined;
    globalThis.ErrorScenes = { offline: {} } as never;
    prefetchOfflineCard({
      idle: (fn) => {
        later = fn;
      },
      importers: { rig, scene },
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
});
