import { describe, expect, it } from 'vitest';
import { durationsFromReport, planShards, rebuild, type ShardsFile } from './e2e-shards.ts';

const file = (shards: string[][], durations: Record<string, number>): ShardsFile => ({
  durations,
  shards,
});
const report = (times: Record<string, number>) => ({
  suites: Object.entries(times).map(([f, seconds]) => ({
    file: f,
    suites: [
      {
        specs: [
          { tests: [{ results: [{ duration: seconds * 500 }, { duration: seconds * 500 }] }] },
        ],
      },
    ],
  })),
});
const load = (shards: string[][], times: Record<string, number>) =>
  shards.map((specs) => specs.reduce((sum, spec) => sum + times[spec], 0));

describe('planShards', () => {
  const durations = {
    'e2e/a.spec.ts': 100,
    'e2e/b.spec.ts': 50,
    'e2e/c.spec.ts': 10,
    'e2e/d.spec.ts': 5,
  };
  const listed = file(
    [['e2e/a.spec.ts'], ['e2e/b.spec.ts'], ['e2e/c.spec.ts'], ['e2e/d.spec.ts']],
    durations,
  );
  const onDisk = Object.keys(durations);

  it('returns each shard as listed', () => {
    expect(planShards(listed, onDisk)).toEqual([
      ['e2e/a.spec.ts'],
      ['e2e/b.spec.ts'],
      ['e2e/c.spec.ts'],
      ['e2e/d.spec.ts'],
    ]);
  });

  it('puts a spec missing from the file on the lightest shard', () => {
    const shards = planShards(listed, [...onDisk, 'e2e/new.spec.ts']);
    expect(shards[3]).toEqual(['e2e/d.spec.ts', 'e2e/new.spec.ts']);
    expect(shards.flat()).toHaveLength(5);
  });

  it('ignores a listed spec that no longer exists, and its weight', () => {
    const shards = planShards(listed, [
      'e2e/b.spec.ts',
      'e2e/c.spec.ts',
      'e2e/d.spec.ts',
      'e2e/new.spec.ts',
    ]);
    expect(shards.flat()).not.toContain('e2e/a.spec.ts');
    expect(shards[0]).toEqual(['e2e/new.spec.ts']);
  });
});

describe('rebuild', () => {
  const times: Record<string, number> = {};
  for (const [i, seconds] of [400, 300, 280, 200, 150, 120, 100, 90, 60, 40, 30, 20].entries()) {
    times[`e2e/s${i}.spec.ts`] = seconds;
  }
  const onDisk = Object.keys(times);

  it('sums attempts per spec file', () => {
    expect(durationsFromReport(report({ 'x.spec.ts': 12 }))).toEqual({ 'e2e/x.spec.ts': 12 });
  });

  it('balances shards greedily and keeps every spec once', () => {
    const rebuilt = rebuild(
      report(Object.fromEntries(onDisk.map((s) => [s.slice(4), times[s]]))),
      onDisk,
    );
    expect(rebuilt.shards).toHaveLength(4);
    expect(rebuilt.shards.flat().sort()).toEqual([...onDisk].sort());
    const loads = load(rebuilt.shards, times);
    expect(Math.max(...loads) - Math.min(...loads)).toBeLessThanOrEqual(40);
  });

  it('weights an unmeasured spec at the default', () => {
    expect(rebuild(report({}), ['e2e/n.spec.ts']).durations['e2e/n.spec.ts']).toBe(30);
  });
});
