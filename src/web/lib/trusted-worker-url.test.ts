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

  it('refuses any other address', async () => {
    const { trustedWorkerUrl } = await import('./trusted-worker-url.ts');
    expect(() => trustedWorkerUrl('/assets/index-abc.js')).toThrow(TypeError);
    expect(() => trustedWorkerUrl('https://evil.example/assets/decode-worker-a.js')).toThrow(
      TypeError,
    );
  });
});
