// Decides which optional CI jobs a change needs, from the changed paths.
//   node tools/ci-paths.ts [--base origin/main] [--files a.ts,b.ts]
// Writes browser, camera, wallets and sdk as true/false to $GITHUB_OUTPUT, else to stdout.
// Fails open: an empty or unreadable diff, or a change to CI itself, turns every job on.
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

export const OUTPUTS = ['browser', 'camera', 'wallets', 'sdk'] as const;
export type CiOutputs = Record<(typeof OUTPUTS)[number], boolean>;

const under = (path: string, ...prefixes: string[]) => prefixes.some((p) => path.startsWith(p));
const matches = (path: string, ...patterns: RegExp[]) => patterns.some((p) => p.test(path));

/** A change here can break any job, so none may be skipped. */
const ALL_ON = (path: string) =>
  path.startsWith('.github/workflows/') ||
  path === 'package.json' ||
  path === '.node-version' ||
  path === 'package-lock.json' ||
  path === 'tools/ci-paths.ts' ||
  path === 'tools/ci-reuse-verdict.ts' ||
  path === 'vitest.config.ts';

const BROWSER = (path: string) =>
  under(
    path,
    'src/web/',
    'src/worker/',
    'src/shared/',
    'src/passkit/',
    'src/generated/',
    'e2e/',
    'migrations/',
    'test/mock-wallets/',
    'test/mock-oidc/',
    'tools/lib/e2e-',
    'tools/e2e-',
    'public/',
    'templates/',
    'workers/',
    'assets/',
    'marketing/',
    'tools/build-',
  ) ||
  matches(
    path,
    /^tsconfig[\w.-]*\.json$/,
    /^playwright[\w.-]*\.ts$/,
    /^(vite\.config\.[\w]+|wrangler\.jsonc)$/,
    /^[\w-]+\.html$/,
  );

const CAMERA = (path: string) =>
  under(
    path,
    'src/web/scan/',
    'src/worker/modules/scan/',
    'tools/lib/e2e-',
    'tools/lib/camera-fixture',
    'tools/e2e-',
    'e2e/helpers/',
  ) ||
  matches(
    path,
    /^e2e\/1[78]-scan[\w-]*camera\.spec\.ts$/,
    /^e2e\/auth\.setup\.ts$/,
    /^playwright(\.camera)?\.config\.ts$/,
  );

const WALLETS = (path: string) =>
  under(
    path,
    'src/worker/modules/wallet-providers/',
    'src/worker/modules/passes/',
    'src/passkit/',
    'src/web/admin/templates/',
    'src/web/admin/passes/',
    'src/shared/',
    'src/worker/platform/',
    'migrations/',
    'test/mock-wallets/',
    'tools/lib/e2e-',
    'e2e/helpers/',
  ) ||
  matches(
    path,
    /^e2e\/\d+-wallets-[\w-]+\.spec\.ts$/,
    /^e2e\/auth\.setup\.ts$/,
    /^playwright(\.wallets)?\.config\.ts$/,
  );

const SDK = (path: string) =>
  under(path, 'sdk/', 'src/generated/openapi', 'tools/gen-sdk-') ||
  path === 'src/shared/sdk-names.ts';

export function classify(files: string[]): CiOutputs {
  const paths = files.map((f) => f.trim().replace(/^\.\//, '')).filter(Boolean);
  if (paths.length === 0 || paths.some(ALL_ON)) {
    return { browser: true, camera: true, wallets: true, sdk: true };
  }
  return {
    browser: paths.some(BROWSER),
    camera: paths.some(CAMERA),
    wallets: paths.some(WALLETS),
    sdk: paths.some(SDK),
  };
}

export function format(outputs: CiOutputs): string {
  return OUTPUTS.map((name) => `${name}=${outputs[name]}\n`).join('');
}

function diffFiles(base: string): string[] {
  const result = spawnSync('git', ['diff', '--name-only', `${base}...HEAD`], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.split('\n') : [];
}

function main(argv: string[]) {
  const arg = (name: string) => {
    const at = argv.indexOf(name);
    return at === -1 ? undefined : argv[at + 1];
  };
  const files = arg('--files');
  const list = files === undefined ? diffFiles(arg('--base') ?? 'origin/main') : files.split(',');
  const text = format(classify(list));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, text);
  else process.stdout.write(text);
}

if (import.meta.main) main(process.argv.slice(2));
