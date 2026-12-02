// Renumbers the migrations a branch adds that sit at or below the base's highest number, above it, and rewrites
// references in the files the branch changed. The integrator runs it at merge; `npm run gen` after, to refresh
// test/setup/schema-snapshot.generated.json. `--check` changes nothing and fails when a rename is needed.
// `node tools/renumber-migrations.ts [--check] [--base origin/main]`
import { execFileSync } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { planRenumber, rewriteReferences } from './lib/renumber-plan.ts';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const check = args.includes('--check');
const base = args.includes('--base') ? (args[args.indexOf('--base') + 1] ?? '') : 'origin/main';

const git = (...a: string[]): string[] =>
  execFileSync('git', a, { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
const sql = (names: string[]): string[] =>
  names.filter((n) => n.startsWith('migrations/') && n.endsWith('.sql')).map((n) => n.slice(11));

const baseNames = sql(git('ls-tree', '-r', '--name-only', base, 'migrations'));
const added = sql(
  git('diff', '--name-only', '--diff-filter=A', `${base}...HEAD`, '--', 'migrations'),
);
const renames = planRenumber(baseNames, added);

if (!renames.length) {
  console.log(`No migration needs renumbering above ${base}.`);
  process.exit(0);
}
for (const r of renames) console.log(`${r.from} -> ${r.to}`);
if (check) process.exit(1);

for (const r of renames)
  renameSync(resolve(root, 'migrations', r.from), resolve(root, 'migrations', r.to));
const changed = git('diff', '--name-only', '--diff-filter=AM', `${base}...HEAD`).filter(
  (f) => !f.startsWith('migrations/') && /\.(ts|tsx|mjs|md|json)$/.test(f),
);
for (const f of changed) {
  const path = resolve(root, f);
  const before = readFileSync(path, 'utf8');
  const after = rewriteReferences(before, renames, baseNames);
  if (after !== before) {
    writeFileSync(path, after);
    console.log(`rewrote ${f}`);
  }
}
