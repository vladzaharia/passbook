// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('trustedWorkerUrl', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('DEV', false);
    Object.defineProperty(window, 'trustedTypes', {
      configurable: true,
      value: { createPolicy: (_n: string, r: { createScriptURL(s: string): string }) => r },
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    Reflect.deleteProperty(window, 'trustedTypes');
  });

  it('admits the decoder worker and the scanner shell worker', async () => {
    const { trustedWorkerUrl } = await import('./trusted-worker-url.ts');
    expect(trustedWorkerUrl('/assets/decode-worker-AbC123.js')).toContain(
      '/assets/decode-worker-AbC123.js',
    );
    expect(trustedWorkerUrl('/scan/sw.js')).toContain('/scan/sw.js');
  });

  it('refuses near-miss same-origin paths', async () => {
    const { trustedWorkerUrl } = await import('./trusted-worker-url.ts');
    for (const path of ['/p/sw.js', '/scan/sw.js.map', '/scan/other.js']) {
      expect(() => trustedWorkerUrl(path), path).toThrow(TypeError);
    }
  });

  it('in dev admits any same-origin path but still refuses cross-origin', async () => {
    vi.stubEnv('DEV', true);
    const { trustedWorkerUrl } = await import('./trusted-worker-url.ts');
    expect(trustedWorkerUrl('/src/anything.ts')).toContain('/src/anything.ts');
    expect(() => trustedWorkerUrl('https://evil.example/x.js')).toThrow(TypeError);
  });

  it('refuses any other address', async () => {
    const { trustedWorkerUrl } = await import('./trusted-worker-url.ts');
    expect(() => trustedWorkerUrl('/assets/index-abc.js')).toThrow(TypeError);
    expect(() => trustedWorkerUrl('https://evil.example/assets/decode-worker-a.js')).toThrow(
      TypeError,
    );
  });
});
