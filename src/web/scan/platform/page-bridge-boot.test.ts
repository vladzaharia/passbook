import { describe, expect, it } from 'vitest';
import source from '../main.tsx?raw';

describe('scan boot starts the page bridge after first paint', () => {
  it('never imports the bridge statically, so its schemas stay out of the first load', () => {
    expect(source).not.toMatch(/^import[^;]*['"]\.\/platform\/page-bridge\.ts['"]/m);
  });

  it('imports it dynamically, only with a native shell, and reports a failed load with a code', () => {
    expect(source).toMatch(/PassBookNative\?: unknown \}\)\.PassBookNative\)/);
    expect(source).toContain("import('./platform/page-bridge.ts')");
    expect(source).toContain("logNativeCode('scan.native_bridge_load_failed')");
    expect(source).toContain('startBridge(false)');
  });
});
