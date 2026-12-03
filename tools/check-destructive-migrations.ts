// Fails when a migration added since the base ref holds a destructive statement (finding D15-06): all tenants share one D1,
// so a DROP or an unfiltered DELETE hits every org. Name a reviewed migration in destructive-migrations-allowlist.ts.
// Auxiliary Workers' workers/*/migrations are covered too; allowlist their files as workers/<name>/<file>.sql.
// Base: $MIGRATIONS_BASE, else $OPENAPI_BASE, else origin/main. Without that ref (shallow clone) it is skipped.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DESTRUCTIVE_ALLOWLIST } from './destructive-migrations-allowlist.ts';
import {
  destructiveFailures,
  missingBaseVerdict,
  normalizeRef,
} from './lib/destructive-failures.ts';

const root = resolve(import.meta.dirname, '..');
const ref = normalizeRef(process.env.MIGRATIONS_BASE ?? process.env.OPENAPI_BASE ?? 'origin/main');

const folders = [
  { dir: 'migrations', prefix: '' },
  ...(existsSync(resolve(root, 'workers')) ? readdirSync(resolve(root, 'workers')) : [])
    .filter((n) => existsSync(resolve(root, 'workers', n, 'migrations')))
    .sort()
    .map((n) => ({ dir: `workers/${n}/migrations`, prefix: `workers/${n}/` })),
];

const added: { name: string; sql: string }[] = [];
for (const { dir, prefix } of folders) {
  let onBase: Set<string>;
  try {
    const out = execFileSync('git', ['ls-tree', '--name-only', `${ref}:${dir}`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    onBase = new Set(out.split('\n'));
  } catch {
    // A folder missing at the base is new: every file in it is added. Only a missing ref skips the check.
    try {
      execFileSync('git', ['rev-parse', '--verify', '-q', `${ref}^{commit}`], {
        cwd: root,
        stdio: 'ignore',
      });
      onBase = new Set();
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
  }
  for (const name of readdirSync(resolve(root, dir)))
    if (name.endsWith('.sql') && !onBase.has(name))
      added.push({ name: `${prefix}${name}`, sql: readFileSync(resolve(root, dir, name), 'utf8') });
}
const failures = destructiveFailures(added, DESTRUCTIVE_ALLOWLIST);
if (failures.length > 0) {
  console.error(`check-destructive-migrations: ${failures.length} failure(s):`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(
  `check-destructive-migrations: ${added.length} added migration(s) checked against ${ref}`,
);
