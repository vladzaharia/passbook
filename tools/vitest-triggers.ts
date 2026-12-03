/**
 * Files outside the import graph that can change any test's result, so `--changed` and `related` run everything when one
 * of them changes. Replaces vitest's default (package.json, vitest/vite config); those stay. Vitest matches these against
 * absolute paths, so every repo-relative pattern is anchored at `root`.
 */
export function rerunTriggers(root: string): string[] {
  const at = (pattern: string) => `${root}/${pattern}`;
  return [
    '**/package.json',
    '**/package-lock.json',
    '**/{vitest,vite}.config.*',
    at('.node-version'),
    at('tsconfig*.json'),
    at('wrangler.jsonc'),
    at('worker-configuration.d.ts'),
    at('test/wrangler.vitest.jsonc'),
    at('test/setup/**'),
    at('migrations/**'),
    // Tests that read CI files through fs.
    at('.github/workflows/**'),
    at('tools/ci-*'),
    // Generated TS and test/helpers are imported, so the import graph covers them. These are read through fs or globbed.
    at('src/generated/**/*.css'),
    at('src/generated/{print-designs,print-metrics,wallet-capabilities}.ts'),
    at('docs/developers/snippets/generated/**'),
    at('public/fonts/**'),
  ];
}
