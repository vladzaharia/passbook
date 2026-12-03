import { globSync, readFileSync } from 'node:fs';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { configDefaults, defineConfig } from 'vitest/config';
import { createFixtureIdentity } from './src/passkit/testing/fixture-identity.ts';

const alias = {
  '@': new URL('./src', import.meta.url).pathname,
  '@passbook/sdk': new URL('./sdk/typescript/src/index.ts', import.meta.url).pathname,
};
// Coverage instrumentation (istanbul in workerd, v8 in node) makes tests 2–3× slower on CI runners.
const timeout = process.argv.includes('--coverage') ? 90_000 : 30_000;

const workerGlobs = ['src/worker/**/*.test.ts', 'test/**/*.test.ts'];
// Files that run in their own isolate (project worker-isolated); each entry says why.
const isolatedFiles: Record<string, string> = {
  // Fails with isolate on too: the font asset answers 404 for NotoSans (pre-existing).
  // Fails after an unidentified neighbour: scanners insert hits a missing org (FK); passes alone. Not diagnosed.
  'src/worker/modules/scan/undo-approval-reservation.test.ts':
    'FK failure when run after other files',
  'src/worker/modules/prints/pdf-scene.test.ts': 'NotoSans font asset 404 (fails isolated too)',
  'src/worker/modules/wallet-providers/lifecycle-parity-messages.test.ts': 'fails after other files (shared module state)',
  'src/worker/modules/wallet-providers/brand-new-instance.test.ts': 'fails after other files (shared module state)',
};
// ScanHub Durable Object state leaks between files: the live-* and scan-hub* suites fail after other files.
for (const f of globSync('src/worker/modules/scan/{live-*,scan-hub*}.test.ts')) isolatedFiles[f] = 'ScanHub DO state leaks between files';
// vi.mock replaces a module only for files that import it afterwards; with isolate off an earlier file has already
// loaded the real module and its importers, so the mock is not applied. vi.resetModules has the same reach.
const usesModuleMocks = (file: string) =>
  /\bvi\.(?:do)?[mM]ock\(|\bvi\.resetModules\(/.test(readFileSync(file, 'utf8'));
const isolatedList = (): string[] => {
  const found = globSync(workerGlobs).filter((f) => !(f in isolatedFiles) && usesModuleMocks(f));
  return [...Object.keys(isolatedFiles), ...found].sort();
};

// One config, two projects: the main one shares a workerd isolate across files (fast); worker-isolated gets one per file.
const workerProject = (name: string, isolated: boolean) => ({
  extends: true,
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations('./migrations');
      // Workflows started through a real binding run in workerd with these bindings, not makeEnv's.
      const signer = await createFixtureIdentity(undefined, {
        now: new Date('2026-01-01T00:00:00.000Z'),
        days: 3650,
        caDays: 3650,
      });
      return {
        wrangler: { configPath: './test/wrangler.vitest.jsonc' },
        // This file lives under test/ so Wrangler cannot load the repository-root .dev.vars.
        // ANALYTICS_SQL is remote-only; tests must not need Cloudflare sign-in or the network.
        remoteBindings: false,
        miniflare: {
          // The keyset suite needs a fresh D1 database for each singleton/retention scenario.
          d1Databases: Object.fromEntries(
            Array.from({ length: 32 }, (_, index) => [
              `KEYSET_TEST_DB_${index}`,
              `credential-keyset-test-${index}`,
            ]),
          ),
          // Tests never read .dev.vars or real secrets: fixtures are generated at setup.
          bindings: {
            TEST_MIGRATIONS: migrations,
            KEK_V1: 'MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDc=',
            // Pinned so a developer's .dev.vars cannot change test outcomes.
            PUBLIC_BASE_URL: 'https://passbook.mobile',
            REDIRECT_HOSTS: 'old.wallet.test',
            OIDC_ISSUER: 'https://id.plrs.im',
            OIDC_CLIENT_ID: 'wallet-placeholder-client-id',
            OIDC_CLIENT_SECRET: 'test-oidc-secret',
            TURNSTILE_SECRET: '1x0000000000000000000000000000000AA',
            SIGNER_PLATFORM_CERTIFICATE: signer.certificate,
            SIGNER_PLATFORM_PRIVATE_KEY: signer.privateKey,
            SIGNER_PLATFORM_INTERMEDIATE: signer.intermediate,
            BREAKGLASS_TOKEN_SHA256: '',
            // Production keeps the scanner off until M1; tests cover it on (and off, by override).
            SCAN_ENABLED: '1',
          },
        },
      };
    }),
  ],
  test: {
    name,
    isolate: isolated,
    // lucide-react's barrel is ~4300 icon modules; workerd fetched each one per test file (10+ s).
    // Pre-bundled it is one module.
    deps: { optimizer: { ssr: { enabled: true, include: ['lucide-react'] } } },
    include: isolated ? isolatedList() : workerGlobs,
    ...(isolated ? {} : { exclude: [...configDefaults.exclude, ...isolatedList()] }),
    // A race test runs several D1 batches in workerd; on a shared CI runner that passes 5 s.
    testTimeout: timeout,
    hookTimeout: timeout,
    setupFiles: [
      './test/setup/als-disable.ts',
      './test/setup/block-network.ts',
      './test/setup/check-responses.ts',
      './test/setup/apply-migrations.ts',
      './test/setup/settle-wait-until.ts',
      './test/setup/settle-workflows.ts',
    ],
  },
});

export default defineConfig({
  // Not under node_modules, which worktrees share (see vite.config.ts).
  cacheDir: new URL('./.cache/vite', import.meta.url).pathname,
  resolve: { alias },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['src/passkit/**/*.test.ts', 'src/shared/**/*.test.ts', 'tools/**/*.test.ts'],
          // Image and package tests decode PNGs; under v8 coverage (coverage-node) they pass 5 s.
          testTimeout: timeout,
          hookTimeout: timeout,
        },
      },
      workerProject('worker', false),
      workerProject('worker-isolated', true),
      {
        extends: true,
        test: {
          name: 'web',
          environment: 'jsdom',
          environmentOptions: { jsdom: { url: 'http://localhost:5173' } },
          include: ['src/web/**/*.test.{ts,tsx}'],
          setupFiles: ['./vitest.setup.web.ts'],
          // Node 25+ defines an empty global localStorage that shadows jsdom's.
          execArgv: ['--no-experimental-webstorage'],
          css: false,
          // Same reason: lazy route imports are slow while the worker project saturates the CPU.
          testTimeout: timeout,
          hookTimeout: timeout,
        },
      },
    ],
    // v8 coverage aborts inside workerd (node:inspector), so `npm run coverage` runs the worker
    // project with istanbul and the rest with v8.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/generated/**', '**/*.test.*'],
      // Per area, so each coverage run (node projects, worker project) checks the files it measures.
      // A CI shard covers part of the suite; thresholds apply when the shards' blobs are merged.
      thresholds: process.env.COVERAGE_SHARD
        ? {}
        : {
            'src/worker/**': { lines: 90, branches: 80 },
            'src/web/**': { lines: 85, branches: 75 },
            'src/passkit/**': { lines: 88, branches: 80 },
            'src/shared/**': { lines: 90, branches: 80 },
          },
    },
  },
});
