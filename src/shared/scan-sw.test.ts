import { describe, expect, it, vi } from 'vitest';
import { SCAN_SHELL_CACHE, scanSwSource } from './scan-sw.ts';

describe('scan shell worker', () => {
  const source = scanSwSource('build-7');

  it('is valid script, versioned by build', () => {
    expect(() => new Function(source)).not.toThrow();
    expect(source).toContain(`${SCAN_SHELL_CACHE}build-7`);
  });

  it('touches only the document, hashed files and the manifest: never /api, never a non-GET', () => {
    expect(source).not.toContain('/api');
    expect(source).toContain("req.method !== 'GET'");
    expect(source).toContain("startsWith('/assets/')");
    expect(source).not.toContain('skipWaiting');
  });

  it('keeps only whole 200 answers', () => {
    expect(source).toContain('res.status === 200 && !res.redirected');
  });
});

describe('scan shell worker push', () => {
  const source = scanSwSource('build-7');

  it('shows ids-only help alerts and opens the scanner on tap', () => {
    expect(source).toContain("addEventListener('push'");
    expect(source).toContain("'Help needed'");
    expect(source).toContain("addEventListener('notificationclick'");
    expect(source).toContain('openWindow');
    expect(source).not.toMatch(/approve/i);
  });

  it('shows a notification for a help payload and ignores anything else', async () => {
    const handlers: Record<string, (e: unknown) => void> = {};
    const shown: unknown[] = [];
    const self = {
      addEventListener: (n: string, h: (e: unknown) => void) => {
        handlers[n] = h;
      },
      registration: { showNotification: async (...a: unknown[]) => void shown.push(a) },
    };
    new Function('self', 'caches', 'fetch', 'location', source)(self, {}, vi.fn(), {
      origin: 'https://x.test',
    });
    const fire = async (data: unknown) => {
      let p: Promise<unknown> | undefined;
      handlers.push?.({
        data: { json: () => data },
        waitUntil: (x: Promise<unknown>) => {
          p = x;
        },
      });
      await p;
    };
    await fire({ type: 'help', id: 'h1', scannerId: 's1' });
    await fire({ type: 'other' });
    expect(shown).toHaveLength(1);
    expect(shown[0]).toEqual(['Help needed', expect.objectContaining({ tag: 'help-h1' })]);
  });
});

describe('scan shell worker and the accepted passes feed', () => {
  it('never answers or caches the feed, its images or any other /api request', () => {
    const handlers: Record<string, (e: unknown) => void> = {};
    const self = {
      addEventListener: (n: string, h: (e: unknown) => void) => {
        handlers[n] = h;
      },
    };
    new Function('self', 'caches', 'fetch', 'location', scanSwSource('b'))(
      self,
      { match: async () => undefined, open: async () => ({ put: async () => undefined }) },
      vi.fn(async () => new Response('x')),
      {
        origin: 'https://x.test',
      },
    );
    for (const path of [
      '/api/v1/scan/accepted-passes',
      '/api/v1/scan/accepted-passes/t1/assets/icon.png?v=abc',
    ]) {
      const respondWith = vi.fn();
      handlers.fetch?.({
        request: { method: 'GET', url: `https://x.test${path}`, mode: 'cors' },
        respondWith,
      });
      expect(respondWith).not.toHaveBeenCalled();
    }
    const respondWith = vi.fn();
    handlers.fetch?.({
      request: { method: 'GET', url: 'https://x.test/assets/app-1.js', mode: 'cors' },
      respondWith,
    });
    expect(respondWith).toHaveBeenCalledOnce();
  });
});

describe('scan shell worker and practice codes', () => {
  it('lets the practice codes request through: it never answers or caches it', () => {
    const handlers: Record<string, (e: unknown) => void> = {};
    const self = {
      addEventListener: (n: string, h: (e: unknown) => void) => {
        handlers[n] = h;
      },
    };
    const cache = { match: vi.fn(), open: vi.fn(), keys: vi.fn() };
    new Function('self', 'caches', 'fetch', 'location', scanSwSource('build-7'))(
      self,
      cache,
      vi.fn(),
      { origin: 'https://x.test' },
    );
    const respondWith = vi.fn();
    handlers.fetch?.({
      request: {
        method: 'GET',
        mode: 'cors',
        url: 'https://x.test/api/v1/scan/practice-kit/codes',
      },
      respondWith,
    });
    expect(respondWith).not.toHaveBeenCalled();
    expect(cache.open).not.toHaveBeenCalled();
    expect(cache.match).not.toHaveBeenCalled();
  });
});
