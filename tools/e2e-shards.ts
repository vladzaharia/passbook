// Splits e2e specs over CI shards by recorded duration (e2e/shards.json).
//   --shard N                   print shard N's spec paths for `playwright test`
//   --sync                      add new specs to the lightest shard at the median time, drop deleted ones
//   --rebuild <report.json>...  rebalance every shard from Playwright JSON reports (one per CI shard);
//                               an unmeasured spec weighs the median
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const SHARD_COUNT = 4;
/** Weight in seconds when nothing has been measured at all. */
export const DEFAULT_SECONDS = 30;
export const SYNC_COMMAND = 'node tools/e2e-shards.ts --sync';

export interface ShardsFile {
  /** Seconds per spec, from the run the file was built from. */
  durations: Record<string, number>;
  shards: string[][];
}

const root = resolve(import.meta.dirname, '..');
const shardsPath = join(root, 'e2e', 'shards.json');
// The e2e project's testIgnore in playwright.config.ts minus its auth.setup.ts branch; a test compares them.
export const NOT_IN_E2E_PROJECT =
  /17-scan-camera\.spec|18-scan-native-camera\.spec\.ts|\d+-wallets-[\w-]+\.spec\.ts/;

export function specsOnDisk(dir = join(root, 'e2e')): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.spec.ts') && !NOT_IN_E2E_PROJECT.test(name))
    .map((name) => `e2e/${name}`)
    .sort();
}

export function medianSeconds(durations: Record<string, number>): number {
  const sorted = Object.values(durations).sort((a, b) => a - b);
  const upper = sorted[Math.floor(sorted.length / 2)];
  if (upper === undefined) return DEFAULT_SECONDS;
  const lower = sorted[Math.ceil(sorted.length / 2) - 1] ?? upper;
  return (lower + upper) / 2;
}

interface Bin {
  specs: string[];
  seconds: number;
}

const lightest = (bins: Bin[]) => bins.reduce((a, b) => (b.seconds < a.seconds ? b : a));

const weight = (file: ShardsFile, spec: string) =>
  file.durations[spec] ?? medianSeconds(file.durations);

/** Listed specs that still exist stay put; unlisted ones go to the currently lightest shard. */
export function planShards(file: ShardsFile, onDisk: string[]): string[][] {
  const exists = new Set(onDisk);
  const listed = new Set(file.shards.flat());
  const bins = Array.from({ length: SHARD_COUNT }, (_, i): Bin => {
    const specs = (file.shards[i] ?? []).filter((spec) => exists.has(spec));
    return { specs, seconds: specs.reduce((sum, spec) => sum + weight(file, spec), 0) };
  });
  const added = onDisk
    .filter((spec) => !listed.has(spec))
    .sort((a, b) => weight(file, b) - weight(file, a));
  for (const spec of added) {
    const bin = lightest(bins);
    bin.specs.push(spec);
    bin.seconds += weight(file, spec);
  }
  return bins.map((bin) => bin.specs);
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
  const onDiskMeasured: Record<string, number> = {};
  for (const spec of onDisk) {
    const seconds = measured[spec];
    if (seconds !== undefined) onDiskMeasured[spec] = seconds;
  }
  const fallback = medianSeconds(onDiskMeasured);
  const durations: Record<string, number> = {};
  for (const spec of onDisk) durations[spec] = Math.round((measured[spec] ?? fallback) * 10) / 10;
  const seconds = (spec: string) => durations[spec] ?? fallback;
  const bins = Array.from({ length: SHARD_COUNT }, (): Bin => ({ specs: [], seconds: 0 }));
  for (const spec of [...onDisk].sort((a, b) => seconds(b) - seconds(a) || a.localeCompare(b))) {
    const bin = lightest(bins);
    bin.specs.push(spec);
    bin.seconds += seconds(spec);
  }
  return { durations, shards: bins.map((bin) => bin.specs.sort()) };
}

function main(argv: string[]) {
  const write = (out: ShardsFile) => writeFileSync(shardsPath, `${JSON.stringify(out, null, 2)}\n`);
  const rebuildAt = argv.indexOf('--rebuild');
  if (rebuildAt >= 0) {
    const paths = argv.slice(rebuildAt + 1);
    if (paths.length === 0) throw new Error('usage: e2e-shards.ts --rebuild <report.json>...');
    const suites = paths.flatMap((p) => JSON.parse(readFileSync(p, 'utf8')).suites as JsonSuite[]);
    write(rebuild({ suites }, specsOnDisk()));
    return;
  }
  const file: ShardsFile = JSON.parse(readFileSync(shardsPath, 'utf8'));
  if (argv.includes('--sync')) {
    const onDisk = specsOnDisk();
    const median = Math.round(medianSeconds(file.durations) * 10) / 10;
    const durations = Object.fromEntries(
      onDisk.map((spec) => [spec, file.durations[spec] ?? median]),
    );
    write({ durations, shards: planShards(file, onDisk) });
    return;
  }
  const shardAt = argv.indexOf('--shard');
  const n = Number(argv[shardAt + 1]);
  if (shardAt < 0 || !Number.isInteger(n) || n < 1 || n > SHARD_COUNT) {
    throw new Error(
      `usage: e2e-shards.ts --shard 1..${SHARD_COUNT} | --sync | --rebuild <report.json>...`,
    );
  }
  console.log((planShards(file, specsOnDisk())[n - 1] ?? []).join(' '));
}

if (import.meta.main) main(process.argv.slice(2));
