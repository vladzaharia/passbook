import { describe, expect, it } from 'vitest';
import { classify, format } from './ci-paths.ts';

const none = { browser: false, camera: false, wallets: false, sdk: false, migrations: false };
const all = { browser: true, camera: true, wallets: true, sdk: true, migrations: true };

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

  it('migrations add browser and migrations', () => {
    expect(classify(['migrations/0400_x.sql'])).toEqual({
      ...none,
      browser: true,
      migrations: true,
    });
  });

  it('unit-only tool changes need nothing', () => {
    expect(classify(['tools/check-sizes.ts'])).toEqual(none);
  });
});

describe('format', () => {
  it('writes one name=value line per output', () => {
    expect(format(none)).toBe(
      'browser=false\ncamera=false\nwallets=false\nsdk=false\nmigrations=false\n',
    );
  });
});
