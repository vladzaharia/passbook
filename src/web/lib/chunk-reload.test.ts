import { afterEach, describe, expect, it, vi } from 'vitest';
import { installChunkReload } from './chunk-reload.ts';

describe('installChunkReload', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('leaves the preload error unhandled so Vite rethrows instead of resolving undefined', () => {
    installChunkReload();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ reload: vi.fn() } as never);
    const event = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(sessionStorage.getItem('chunk-reload')).toBe('1');
  });
});
