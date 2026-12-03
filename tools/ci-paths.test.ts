import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classify, format } from './ci-paths.ts';

const none = { browser: false, camera: false, wallets: false, sdk: false };
const all = { browser: true, camera: true, wallets: true, sdk: true };

describe('classify', () => {
  it.each([[['docs/design/x.md', 'ios/App/a.swift', 'android/app/b.kt']], [['README.md']]])(
    'docs, ios and android turn everything off',
    (files) => {
      expect(classify(files)).toEqual(none);
    },
  );

  it.each([
    [['.github/workflows/ci.yml']],
    [['package.json']],
    [['package-lock.json']],
    [['tools/ci-paths.ts', 'docs/a.md']],
    [[]],
    [['']],
  ])('fails open', (files) => {
    expect(classify(files)).toEqual(all);
  });

  it('web change needs the browser job only', () => {
    expect(classify(['src/web/admin/a.tsx'])).toEqual({ ...none, browser: true });
  });

  it('scanner client adds camera', () => {
    expect(classify(['src/web/scan/app.tsx'])).toEqual({ ...none, browser: true, camera: true });
    expect(classify(['e2e/18-scan-native-camera.spec.ts'])).toEqual({
      ...none,
      browser: true,
      camera: true,
    });
  });

  it('wallet code adds wallets', () => {
    expect(classify(['src/worker/modules/wallet-providers/google/a.ts'])).toEqual({
      ...none,
      browser: true,
      wallets: true,
    });
    expect(classify(['e2e/61-wallets-google.spec.ts', 'playwright.wallets.config.ts'])).toEqual({
      ...none,
      browser: true,
      wallets: true,
    });
  });

  it('sdk inputs add sdk', () => {
    expect(classify(['sdk/go/a.go'])).toEqual({ ...none, sdk: true });
    expect(classify(['src/generated/openapi.json'])).toEqual({ ...none, browser: true, sdk: true });
    expect(classify(['tools/gen-sdk-py.ts'])).toEqual({ ...none, sdk: true });
  });

  it('migrations add browser and wallets', () => {
    expect(classify(['migrations/0400_x.sql'])).toEqual({ ...none, browser: true, wallets: true });
  });

  it('camera inputs add camera', () => {
    for (const file of [
      'e2e/17-scan-camera.spec.ts',
      'tools/lib/camera-fixture.ts',
      'e2e/helpers/auth.ts',
      'e2e/auth.setup.ts',
      'src/worker/modules/scan/act.ts',
    ]) {
      expect(classify([file]).camera, file).toBe(true);
    }
  });

  it('browser inputs outside src add browser', () => {
    for (const file of [
      'scan.html',
      'public/a.png',
      'templates/x/a.json',
      'workers/uptime-probe/a.ts',
    ]) {
      expect(classify([file]).browser, file).toBe(true);
    }
  });

  it('fails open on the config of the lane itself', () => {
    expect(classify(['vitest.config.ts'])).toEqual(all);
    expect(classify(['tools/ci-reuse-verdict.ts'])).toEqual(all);
  });

  it('every e2e spec is selected by the output of the config that runs it', () => {
    const specs = readdirSync(new URL('../e2e/', import.meta.url)).filter((f) =>
      f.endsWith('.spec.ts'),
    );
    expect(specs.length).toBeGreaterThan(50);
    for (const spec of specs) {
      const output = /camera\.spec/.test(spec)
        ? 'camera'
        : /\d+-wallets-/.test(spec)
          ? 'wallets'
          : 'browser';
      expect(classify([`e2e/${spec}`])[output], spec).toBe(true);
    }
  });

  it('marketing pages, assets, build tools and tsconfig select e2e', () => {
    for (const f of [
      'marketing/door.html',
      'assets/icons/a.svg',
      'tools/build-icons.ts',
      'tsconfig.web.json',
    ])
      expect(classify([f]).browser, f).toBe(true);
    expect(classify(['.node-version'])).toEqual(all);
  });

  it('unit-only tool changes need nothing', () => {
    expect(classify(['tools/check-sizes.ts'])).toEqual(none);
  });
});

describe('format', () => {
  it('writes one name=value line per output', () => {
    expect(format(none)).toBe('browser=false\ncamera=false\nwallets=false\nsdk=false\n');
  });
});
