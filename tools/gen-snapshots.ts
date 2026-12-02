// Refreshes the two snapshots that only the worker test runtime can write: docs/api/operation-ids.json and
// docs/api/openapi.v1.json (openapi-snapshot.test.ts) and src/worker/__snapshots__/app-routes.txt (app-routes.test.ts).
// Order matters: the snapshot embeds the examples in docs/api/reference, and those are sampled from the snapshot's
// schemas, so the snapshot is written, then the examples, then the snapshot again. Run `npm run gen` after, then commit.
// `--update` goes after the paths: before them vitest ignores it.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const tests = ['src/worker/app-routes.test.ts', 'src/worker/platform/openapi-snapshot.test.ts'];

const run = (cmd: string, args: string[]): void => {
  const r = spawnSync(cmd, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, NODE_OPTIONS: '--no-experimental-webstorage' },
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const snapshots = (): void => run('npx', ['vitest', 'run', ...tests, '--maxWorkers=2', '--update']);

snapshots();
run('node', ['tools/gen-reference-examples.ts']);
snapshots();
