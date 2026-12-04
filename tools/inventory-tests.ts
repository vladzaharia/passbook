// The tests that enumerate a registry or the whole codebase (every route, column, audit action, step-up route,
// OpenAPI operation). A PR that adds a route, column, action, error code or log code runs these at hand-off instead
// of whole folders. `npm run test:inventories [-- extra vitest args]`. Add a test here when it enumerates something.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const platform = (names: string[]) => names.map((n) => `src/worker/platform/${n}.test.ts`);

export const INVENTORY_TESTS: string[] = [
  ...platform([
    'route-inventory',
    'route-guards-kept',
    'platform-route-guards',
    'platform-key-isolation',
    'router-middleware-leaks',
    'step-up',
    'app-session-inventory',
    'app-session-step-up-routes',
    'feature-guard',
    'openapi-snapshot',
    'openapi-lists',
    'openapi-secret-keys',
    'openapi-guard-parity',
    'openapi-feature',
    'openapi-examples',
    'openapi-sdk',
    'openapi-webhooks',
    'authority-tables',
    'authority-part-tables',
    'authority-schema-lists',
    'authority-columns',
    'authority-catalog',
    'org-entitlements-paths',
    'rate-limit-wrangler',
  ]),
  'src/worker/app-routes.test.ts',
  'src/worker/money-routes.test.ts',
  'src/web/lib/actions.test.ts',
  'src/web/lib/nav.test.ts',
  'src/web/scan/api/scan-api.test.ts',
  'src/worker/modules/feature-flags-coverage.test.ts',
  'src/worker/modules/passes/linked-inventory.test.ts',
  'src/worker/modules/scan/badge-flow-step-up.test.ts',
  'src/worker/modules/scan/badge-flow-unbind.test.ts',
  'tools/step-up-producer.test.ts',
  'tools/authority-scope-opaque.test.ts',
];

// vitest routes by path (vitest.config.ts): src/worker and test -> worker (workerd), src/web -> web (jsdom),
// src/passkit, src/shared and tools -> unit (node). One invocation per group keeps each far under 9 minutes.
const projectOf = (f: string) =>
  f.startsWith('src/web/')
    ? 'web'
    : f.startsWith('src/worker/') || f.startsWith('test/')
      ? 'worker'
      : 'unit';

export function missingInventoryTests(files = INVENTORY_TESTS, cwd = root): string[] {
  return files.filter((f) => !existsSync(resolve(cwd, f)));
}

export function inventoryGroups(files = INVENTORY_TESTS): { project: string; files: string[] }[] {
  const groups = ['worker', 'web', 'unit'].map((project) => ({
    project,
    files: files.filter((f) => projectOf(f) === project),
  }));
  return groups.filter((g) => g.files.length);
}

if (import.meta.main) {
  const missing = missingInventoryTests();
  if (missing.length) {
    console.error(`test:inventories lists files that do not exist:\n  ${missing.join('\n  ')}`);
    process.exit(1);
  }
  const env = { ...process.env, NODE_OPTIONS: '--no-experimental-webstorage' };
  let failed = false;
  for (const { project, files } of inventoryGroups()) {
    const run = spawnSync(
      'npx',
      [
        'vitest',
        'run',
        '--project',
        project,
        '--maxWorkers=4',
        // Route-wide sweeps and the OpenAPI build take 30 s or more on a loaded machine (load ~100).
        '--testTimeout=120000',
        '--hookTimeout=120000',
        ...process.argv.slice(2),
        ...files,
      ],
      { cwd: root, stdio: 'inherit', env },
    );
    if (run.status !== 0) failed = true;
  }
  // The secrets job also fails a PR; run it here where gitleaks is installed (CI installs it).
  const probe = spawnSync('gitleaks', ['version'], { stdio: 'ignore' });
  if (probe.error)
    console.log('test:inventories: gitleaks is not installed, skipping the secrets scan');
  else {
    const scan = spawnSync('gitleaks', ['dir', '.', '--no-banner', '--redact'], {
      cwd: root,
      stdio: 'inherit',
    });
    if (scan.status !== 0) failed = true;
  }
  process.exit(failed ? 1 : 0);
}
