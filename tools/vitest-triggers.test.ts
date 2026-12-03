// @ts-expect-error picomatch ships no types
import picomatch from 'picomatch';
import { describe, expect, it } from 'vitest';
import { rerunTriggers } from './vitest-triggers.ts';

// Vitest's bundled matcher is picomatch 4 with `{ dot: true }` (cli-api: forceRerunTriggers).
const pm = picomatch as (
  patterns: string[],
  options: { dot: boolean },
) => (path: string) => boolean;

const root = '/work/repo';
const samples = [
  'package.json',
  'package-lock.json',
  'vitest.config.ts',
  'vite.config.ts',
  '.node-version',
  'tsconfig.worker.json',
  'wrangler.jsonc',
  'worker-configuration.d.ts',
  'test/wrangler.vitest.jsonc',
  'test/setup/block-network.ts',
  'migrations/0001_platform.sql',
  '.github/workflows/ci.yml',
  'tools/ci-reuse-verdict.test.ts',
  'src/generated/tokens.css',
  'src/generated/print-designs.ts',
  'src/generated/wallet-capabilities.ts',
  'docs/developers/snippets/generated/a/b.ts',
  'public/fonts/NotoSans.ttf',
];

describe('rerunTriggers', () => {
  const triggers = rerunTriggers(root);
  const isMatch = pm(triggers, { dot: true });

  it.each(samples)('matches the absolute path of %s', (sample) => {
    expect(isMatch(`${root}/${sample}`)).toBe(true);
  });

  it.each(triggers)('trigger %s matches some sample', (trigger) => {
    expect(samples.some((sample) => pm([trigger], { dot: true })(`${root}/${sample}`))).toBe(true);
  });

  it.each(['src/worker/app.ts', 'src/generated/routes.ts', 'docs/design/a.md'])(
    'leaves %s to the import graph',
    (sample) => {
      expect(isMatch(`${root}/${sample}`)).toBe(false);
    },
  );
});
