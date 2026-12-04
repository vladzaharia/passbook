// Runs `vitest related` for the files changed against a base, once per project that has tests importing them.
// `npm run test:related [-- <base>]`, base defaults to origin/main. Covers committed and uncommitted changes.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const git = (args: string[]) =>
  spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.split('\n').filter(Boolean);

if (import.meta.main) {
  const base = process.argv[2] ?? 'origin/main';
  const changed = [
    ...new Set([
      ...git(['diff', '--name-only', `${base}...HEAD`]),
      ...git(['diff', '--name-only', 'HEAD']),
      ...git(['ls-files', '--others', '--exclude-standard']),
    ]),
  ].filter((f) => /\.(ts|tsx)$/.test(f) && existsSync(resolve(root, f)));
  if (!changed.length) {
    console.log(`test:related: no changed source files against ${base}`);
    process.exit(0);
  }
  let status = 0;
  for (const project of ['unit', 'worker', 'web']) {
    console.log(`test:related: ${project}, ${changed.length} changed files`);
    const run = spawnSync(
      'npx',
      [
        'vitest',
        'related',
        '--run',
        '--project',
        project,
        '--maxWorkers=2',
        '--passWithNoTests',
        ...changed,
      ],
      {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, NODE_OPTIONS: '--no-experimental-webstorage' },
      },
    );
    status ||= run.status ?? 1;
  }
  process.exit(status);
}
