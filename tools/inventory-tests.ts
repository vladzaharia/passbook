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
  'tools/step-up-producer.test.ts',
];

export function missingInventoryTests(files = INVENTORY_TESTS, cwd = root): string[] {
  return files.filter((f) => !existsSync(resolve(cwd, f)));
}

if (import.meta.main) {
  const missing = missingInventoryTests();
  if (missing.length) {
    console.error(`test:inventories lists files that do not exist:\n  ${missing.join('\n  ')}`);
    process.exit(1);
  }
  const run = spawnSync(
    'npx',
    [
      'vitest',
      'run',
      '--project',
      'worker',
      '--project',
      'web',
      '--project',
      'unit',
      '--maxWorkers=4',
      // Loaded machines make the route-wide tests slow; a 30 s default reads as a failure.
      '--testTimeout=120000',
      '--hookTimeout=120000',
      ...process.argv.slice(2),
      ...INVENTORY_TESTS,
    ],
    {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, NODE_OPTIONS: '--no-experimental-webstorage' },
    },
  );
  process.exit(run.status ?? 1);
}
