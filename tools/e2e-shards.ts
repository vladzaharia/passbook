// Splits e2e specs over CI shards by recorded duration. `--shard N` prints shard N's spec paths for
// `playwright test`; `--rebuild <playwright-json-report>` rewrites e2e/shards.json from a run's times.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const SHARD_COUNT = 4;
/** Weight in seconds for a spec with no recorded duration. */
export const DEFAULT_SECONDS = 30;

export interface ShardsFile {
  /** Seconds per spec, from the run the file was built from. */
  durations: Record<string, number>;
  shards: string[][];
}

const root = resolve(import.meta.dirname, '..');
const shardsPath = join(root, 'e2e', 'shards.json');
// Keep in step with the e2e project's testIgnore in playwright.config.ts.
const NOT_IN_E2E_PROJECT =
  /17-scan-camera\.spec|18-scan-native-camera\.spec\.ts|\d+-wallets-[\w-]+\.spec\.ts/;

export function specsOnDisk(dir = join(root, 'e2e')): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.spec.ts') && !NOT_IN_E2E_PROJECT.test(name))
    .map((name) => `e2e/${name}`)
    .sort();
}

const weight = (file: ShardsFile, spec: string) => file.durations[spec] ?? DEFAULT_SECONDS;

/** Listed specs that still exist stay put; unlisted ones go to the currently lightest shard. */
export function planShards(file: ShardsFile, onDisk: string[]): string[][] {
  const exists = new Set(onDisk);
  const listed = new Set(file.shards.flat());
  const shards = Array.from({ length: SHARD_COUNT }, (_, i) =>
    (file.shards[i] ?? []).filter((spec) => exists.has(spec)),
  );
  const load = shards.map((specs) => specs.reduce((sum, spec) => sum + weight(file, spec), 0));
  const added = onDisk
    .filter((spec) => !listed.has(spec))
    .sort((a, b) => weight(file, b) - weight(file, a));
  for (const spec of added) {
    const lightest = load.indexOf(Math.min(...load));
    shards[lightest].push(spec);
    load[lightest] += weight(file, spec);
  }
  return shards;
}

interface JsonSuite {
  file?: string;
  suites?: JsonSuite[];
  specs?: { tests: { results: { duration: number }[] }[] }[];
}

/** Seconds per spec file, summed over every attempt of every test in a Playwright JSON report. */
export function durationsFromReport(report: { suites: JsonSuite[] }): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (suite: JsonSuite, file: string | undefined) => {
    const current = suite.file ?? file;
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        for (const result of test.results) {
          if (current)
            out[`e2e/${current}`] = (out[`e2e/${current}`] ?? 0) + result.duration / 1000;
        }
      }
    }
    for (const child of suite.suites ?? []) walk(child, current);
  };
  for (const suite of report.suites) walk(suite, undefined);
  return out;
}

/** Greedy: longest spec first, onto the lightest shard. */
export function rebuild(report: { suites: JsonSuite[] }, onDisk: string[]): ShardsFile {
  const measured = durationsFromReport(report);
  const durations: Record<string, number> = {};
  for (const spec of onDisk)
    durations[spec] = Math.round((measured[spec] ?? DEFAULT_SECONDS) * 10) / 10;
  const shards: string[][] = Array.from({ length: SHARD_COUNT }, () => []);
  const load = shards.map(() => 0);
  for (const spec of [...onDisk].sort(
    (a, b) => durations[b] - durations[a] || a.localeCompare(b),
  )) {
    const lightest = load.indexOf(Math.min(...load));
    shards[lightest].push(spec);
    load[lightest] += durations[spec];
  }
  for (const specs of shards) specs.sort();
  return { durations, shards };
}

function main(argv: string[]) {
  const rebuildAt = argv.indexOf('--rebuild');
  if (rebuildAt >= 0) {
    const report = JSON.parse(readFileSync(argv[rebuildAt + 1], 'utf8'));
    writeFileSync(shardsPath, `${JSON.stringify(rebuild(report, specsOnDisk()), null, 2)}\n`);
    return;
  }
  const shardAt = argv.indexOf('--shard');
  const n = Number(argv[shardAt + 1]);
  if (shardAt < 0 || !Number.isInteger(n) || n < 1 || n > SHARD_COUNT) {
    throw new Error(`usage: e2e-shards.ts --shard 1..${SHARD_COUNT} | --rebuild <report.json>`);
  }
  const file: ShardsFile = JSON.parse(readFileSync(shardsPath, 'utf8'));
  console.log(planShards(file, specsOnDisk())[n - 1].join(' '));
}

if (import.meta.main) main(process.argv.slice(2));
