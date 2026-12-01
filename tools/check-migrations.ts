// Fails when a migration that exists on the base ref was edited or deleted. Production applies each
// migration once by name, so an in-place edit never reaches it. Run in `npm run check:rules`.
// Base: $MIGRATIONS_BASE, else $OPENAPI_BASE, else origin/main. Without that ref it is skipped locally and fails in CI.
// Also fails when a file added on the branch is numbered below the base's highest (D1 applies by name; see tools/migration-order-allowlist.ts).
// Also fails when the wallet release the migrations leave differs from RELEASE (release.ts); that check needs no ref.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RELEASE } from '../src/worker/modules/wallet-providers/release.ts';
import { missingBaseVerdict, normalizeRef } from './lib/destructive-failures.ts';
import { showAt } from './lib/git-show.ts';
import { migrationNumberProblems } from './lib/migration-numbers.ts';
import { migrationOrderFailures } from './lib/migration-order.ts';
import { baseMigrationFiles, frozenFailures } from './lib/migrations-frozen.ts';
import { releaseMirrorProblems } from './lib/wallet-release-sql.ts';
import { MIGRATION_ORDER_ALLOWLIST } from './migration-order-allowlist.ts';

const root = resolve(import.meta.dirname, '..');
const ref = normalizeRef(process.env.MIGRATIONS_BASE ?? process.env.OPENAPI_BASE ?? 'origin/main');

const numbers = migrationNumberProblems(
  readdirSync(resolve(root, 'migrations')).filter((name) => name.endsWith('.sql')),
);
if (numbers.duplicates.length > 0 || numbers.malformed.length > 0) {
  console.error(`check-migrations: migration numbers are not unique:`);
  for (const d of numbers.duplicates) console.error(`  ${d.number}: ${d.files.join(', ')}`);
  for (const m of numbers.malformed)
    console.error(`  ${m}: name must start with a 4-digit number and _`);
  process.exit(1);
}

const mirror = releaseMirrorProblems(
  readdirSync(resolve(root, 'migrations'))
    .filter((name) => name.endsWith('.sql'))
    .map((name) => ({ name, sql: readFileSync(resolve(root, 'migrations', name), 'utf8') })),
  RELEASE,
);
if (mirror.length > 0) {
  console.error(`check-migrations: the wallet release is out of step:`);
  for (const p of mirror) console.error(`  ${p}`);
  process.exit(1);
}

function baseFiles(dir: string): string[] | null {
  try {
    const out = execFileSync('git', ['ls-tree', '--name-only', `${ref}:${dir}`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out
      .split('\n')
      .filter((f) => f.endsWith('.sql'))
      .map((f) => `${dir}/${f}`);
  } catch {
    return null;
  }
}

const workerDirs = readdirSync(resolve(root, 'workers'), { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(resolve(root, 'workers', d.name, 'migrations')))
  .map((d) => `workers/${d.name}/migrations`);
const refExists = (() => {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], {
      cwd: root,
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
})();
const files = refExists ? baseMigrationFiles(['migrations', ...workerDirs], baseFiles) : null;
if (files === null) {
  if (missingBaseVerdict(process.env) === 'fail') {
    console.error(`check-migrations: base ref ${ref} not available in CI (fetch the history)`);
    process.exit(1);
  }
  console.log(`check-migrations: ${ref} not available, skipped`);
} else {
  const base = new Map<string, string>();
  for (const file of files) {
    const text = showAt(root, ref, file);
    if (text !== null) base.set(file, text);
  }
  const failures = frozenFailures({
    base,
    read: (file) => {
      const path = resolve(root, file);
      return existsSync(path) ? readFileSync(path, 'utf8') : null;
    },
  });
  const current = ['migrations', ...workerDirs].flatMap((dir) =>
    readdirSync(resolve(root, dir))
      .filter((name) => name.endsWith('.sql'))
      .map((name) => `${dir}/${name}`),
  );
  failures.push(
    ...migrationOrderFailures({ base: files, current, allowlist: MIGRATION_ORDER_ALLOWLIST }),
  );
  if (failures.length > 0) {
    console.error(`check-migrations: ${failures.length} failure(s) against ${ref}:`);
    for (const f of failures) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log(`check-migrations: ${base.size} migrations unchanged against ${ref}`);
}
