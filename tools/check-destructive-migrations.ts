// Fails when a migration added since the base ref holds a destructive statement (finding D15-06): all tenants share one D1,
// so a DROP or an unfiltered DELETE hits every org. Name a reviewed migration in destructive-migrations-allowlist.ts.
// Base: $MIGRATIONS_BASE, else $OPENAPI_BASE, else origin/main. Without that ref (shallow clone) it is skipped.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DESTRUCTIVE_ALLOWLIST } from './destructive-migrations-allowlist.ts';
import {
  destructiveFailures,
  missingBaseVerdict,
  normalizeRef,
} from './lib/destructive-failures.ts';

const root = resolve(import.meta.dirname, '..');
const ref = normalizeRef(process.env.MIGRATIONS_BASE ?? process.env.OPENAPI_BASE ?? 'origin/main');

let onBase: Set<string>;
try {
  const out = execFileSync('git', ['ls-tree', '--name-only', `${ref}:migrations`], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  onBase = new Set(out.split('\n'));
} catch {
  if (missingBaseVerdict(process.env) === 'fail') {
    console.error(
      `check-destructive-migrations: base ref ${ref} not available in CI (fetch the history)`,
    );
    process.exit(1);
  }
  console.log(`check-destructive-migrations: ${ref} not available, skipped`);
  process.exit(0);
}

const added = readdirSync(resolve(root, 'migrations'))
  .filter((name) => name.endsWith('.sql') && !onBase.has(name))
  .map((name) => ({ name, sql: readFileSync(resolve(root, 'migrations', name), 'utf8') }));
const failures = destructiveFailures(added, DESTRUCTIVE_ALLOWLIST);
if (failures.length > 0) {
  console.error(`check-destructive-migrations: ${failures.length} failure(s):`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(
  `check-destructive-migrations: ${added.length} added migration(s) checked against ${ref}`,
);
