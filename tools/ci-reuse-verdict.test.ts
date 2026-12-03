import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CI_WORKFLOW_PATH,
  decide,
  deployRunProblem,
  FULL_JOBS,
  gateProblems,
  resolveBase,
  resolveVerdict,
  type VerdictInput,
  type VerdictJob,
  type VerdictRun,
} from './ci-reuse-verdict.ts';

const REPO = 'owner/wallet';
const fullJobs = (): VerdictJob[] =>
  Object.entries(FULL_JOBS).flatMap(([name, size]) =>
    size === 1
      ? [{ name, conclusion: 'success' }]
      : Array.from({ length: size }, (_, i) => ({
          name: `${name} (${i + 1})`,
          conclusion: 'success',
        })),
  );
const run = (over: Partial<VerdictRun> = {}): VerdictRun => ({
  id: 10,
  name: 'ci',
  path: CI_WORKFLOW_PATH,
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  headSha: 'pr',
  headRepository: REPO,
  runAttempt: 1,
  jobs: fullJobs(),
  jobsAttempt: 1,
  ...over,
});
const input = (runs: VerdictRun[], over: Partial<VerdictInput> = {}): VerdictInput => ({
  repo: REPO,
  currentRunId: 99,
  headTree: 'T',
  candidates: [
    { sha: 'merge', tree: 'T', runs: [] },
    { sha: 'pr', tree: 'T', runs },
    { sha: 'main-prev', tree: 'OLD', runs: [run({ id: 1, headSha: 'main-prev' })] },
  ],
  ...over,
});

describe('ci reuse verdict', () => {
  it('reuses a full success on an identical tree', () => {
    expect(decide(input([run()]))).toMatchObject({ reuse: true, runId: 10 });
  });

  it('does not reuse when no commit has the same tree', () => {
    expect(decide(input([run()], { headTree: 'OTHER' })).reuse).toBe(false);
  });

  it('does not reuse while a run is in progress', () => {
    const v = decide(input([run(), run({ id: 11, status: 'in_progress', conclusion: null })]));
    expect(v).toMatchObject({ reuse: false });
    expect(v.reason).toMatch(/not finished/);
  });

  it('does not reuse a failed or cancelled run', () => {
    expect(decide(input([run({ conclusion: 'failure' })])).reuse).toBe(false);
    expect(decide(input([run({ conclusion: 'cancelled' })])).reuse).toBe(false);
  });

  it('does not reuse when a red and a green run share the tree', () => {
    const v = decide(input([run(), run({ id: 12, conclusion: 'failure' })]));
    expect(v.reuse).toBe(false);
    expect(decide(input([run(), run({ id: 12, conclusion: 'cancelled' })])).reuse).toBe(false);
    // The red run may sit on another commit with the same tree.
    const other = input([run()]);
    const [first] = other.candidates;
    if (!first) throw new Error('no candidate');
    first.runs = [run({ id: 13, headSha: 'merge', conclusion: 'failure' })];
    expect(decide(other).reuse).toBe(false);
  });

  it('does not reuse a run that lacks a full-lane job or has a skipped one', () => {
    const without = fullJobs().filter((j) => j.name !== 'worker (16)');
    expect(decide(input([run({ jobs: without })])).reason).toMatch(/worker \(16\) did not run/);
    const skipped = fullJobs().map((j) =>
      j.name === 'camera' ? { ...j, conclusion: 'skipped' } : j,
    );
    expect(decide(input([run({ jobs: skipped })])).reuse).toBe(false);
    const oneLeg = fullJobs().map((j) =>
      j.name === 'e2e (2)' ? { ...j, conclusion: 'failure' } : j,
    );
    expect(decide(input([run({ jobs: oneLeg })])).reuse).toBe(false);
  });

  it('needs every matrix leg exactly once', () => {
    const jobs = fullJobs();
    expect(decide(input([run({ jobs: jobs.filter((j) => j.name !== 'e2e (3)') })])).reason).toMatch(
      /e2e \(3\) did not run/,
    );
    expect(
      decide(input([run({ jobs: jobs.filter((j) => !j.name.startsWith('worker (2')) })])).reuse,
    ).toBe(false);
    expect(
      decide(input([run({ jobs: [...jobs, { name: 'e2e (1)', conclusion: 'success' }] })])).reason,
    ).toMatch(/appears 2 times/);
    expect(
      decide(input([run({ jobs: [...jobs, { name: 'e2e (4)', conclusion: 'success' }] })])).reason,
    ).toMatch(/unexpected/);
    expect(decide(input([run({ jobs: [{ name: 'e2e (1)', conclusion: 'success' }] })])).reuse).toBe(
      false,
    );
  });

  it('keeps FULL_JOBS in step with the matrices in ci.yml', () => {
    const text = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
    const body = text.split(/^jobs:\n/m)[1] ?? '';
    const blocks = body.split(/^ {2}(?=[a-z][a-z0-9-]*:$)/m).filter(Boolean);
    const sizes: Record<string, number> = {};
    for (const block of blocks) {
      const name = block.match(/^([a-z][a-z0-9-]*):/)?.[1];
      if (!name) continue;
      // A fromJSON matrix names the full lane's legs first: `full == 'true' && '[1,2,..]' || '[1]'`.
      const shards = block.match(/^ {8}shard: .*?\[([^\]]*)\]/m)?.[1];
      sizes[name] = shards ? shards.split(',').length : 1;
    }
    delete sizes.predeploy; // release branch only
    expect(sizes).toEqual(FULL_JOBS);
  });

  it('keeps gate needs equal to every full job but gate', () => {
    const text = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
    const needs = text.match(/^ {2}gate:\n[\s\S]*?^ {4}needs: \[([^\]]*)\]/m)?.[1] ?? '';
    const expected = Object.keys(FULL_JOBS).filter((name) => name !== 'gate');
    expect(
      needs
        .split(',')
        .map((n) => n.trim())
        .sort(),
    ).toEqual(expected.sort());
  });

  it('keys the playwright node_modules caches to the container image digest', () => {
    const text = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
    const digests = new Set(
      [...text.matchAll(/image: mcr\.microsoft\.com\/playwright@sha256:([0-9a-f]{64})/g)].map(
        (m) => m[1],
      ),
    );
    const keys = [...text.matchAll(/key: nm-\$\{\{ runner\.os \}\}-playwright-([0-9a-f]+)-/g)].map(
      (m) => m[1],
    );
    expect(digests.size).toBe(1);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect([...digests][0]?.startsWith(key ?? '')).toBe(true);
  });

  it('never accepts a run with the affected lane worker legs', () => {
    const jobs = fullJobs().filter((j) => !/^worker \((5|6|7|8|9|1\d)\)$/.test(j.name));
    expect(jobs.filter((j) => j.name.startsWith('worker (')).length).toBe(4);
    const verdict = decide(input([run({ jobs })]));
    expect(verdict.reuse).toBe(false);
    expect(verdict.reason).toMatch(/worker \(5\) did not run/);
  });

  it('does not count a reused (skipped) run as full', () => {
    const reused = fullJobs().map((j) =>
      ['lane', 'secrets', 'gate'].includes(j.name) ? j : { ...j, conclusion: 'skipped' },
    );
    expect(decide(input([run({ jobs: reused })])).reuse).toBe(false);
  });

  it('never counts a fork run', () => {
    expect(decide(input([run({ headRepository: 'fork/wallet' })])).reuse).toBe(false);
    expect(decide(input([run({ headRepository: null })])).reuse).toBe(false);
  });

  it('never counts another workflow, even one named ci', () => {
    expect(decide(input([run({ path: '.github/workflows/other.yml' })])).reuse).toBe(false);
    expect(decide(input([run({ path: '.github/workflows/ci.yml.bak' })])).reuse).toBe(false);
    const ref = (path: string, headBranch = 'main') =>
      decide(input([run({ path, headBranch })])).reuse;
    expect(ref(`${CI_WORKFLOW_PATH}@refs/heads/main`)).toBe(true);
    expect(ref(`${CI_WORKFLOW_PATH}@pr`)).toBe(true); // the sha form
    expect(ref(`${CI_WORKFLOW_PATH}@main`)).toBe(false); // a bare branch collides with sibling files
    expect(ref('.github/workflows/ci.yml@x.yml', 'x.yml')).toBe(false);
    // A sibling file whose name starts with ci.yml@ is another workflow.
    expect(ref('.github/workflows/ci.yml@x.yml')).toBe(false);
    expect(ref(`${CI_WORKFLOW_PATH}@refs/heads/other`)).toBe(false);
  });

  it('never counts a pull_request run, whatever its head sha', () => {
    for (const event of ['pull_request', 'pull_request_target', 'workflow_dispatch', 'schedule']) {
      expect(decide(input([run({ event })])).reuse).toBe(false);
    }
  });

  it('counts only the latest attempt', () => {
    // Attempt 1 passed, attempt 2 failed: the run reports the latest conclusion.
    expect(
      decide(input([run({ runAttempt: 2, jobsAttempt: 2, conclusion: 'failure' })])).reuse,
    ).toBe(false);
    // Attempt 2 still running.
    expect(
      decide(
        input([run({ runAttempt: 2, jobsAttempt: 1, status: 'in_progress', conclusion: null })]),
      ).reuse,
    ).toBe(false);
    // Jobs read from an earlier attempt do not prove the latest one.
    expect(decide(input([run({ runAttempt: 2, jobsAttempt: 1 })])).reuse).toBe(false);
    expect(decide(input([run({ runAttempt: 2, jobsAttempt: 2 })])).reuse).toBe(true);
  });

  it('ignores the current run', () => {
    expect(decide(input([run({ id: 99 })])).reuse).toBe(false);
  });
});

describe('resolveVerdict', () => {
  const git = (args: string[]) => {
    if (args[0] === 'rev-list') return 'merge pr main-prev\n';
    const sha = args[1]?.replace('^{tree}', '') ?? '';
    return sha === 'HEAD' || sha === 'merge' || sha === 'pr' ? 'T\n' : 'OLD\n';
  };
  const gh = (args: string[]) =>
    args.some((a) => a.includes('/jobs'))
      ? fullJobs()
          .map((j) => JSON.stringify(j))
          .join('\n')
      : JSON.stringify({
          total: 1,
          runs: [
            {
              id: 10,
              name: 'ci',
              path: CI_WORKFLOW_PATH,
              event: 'push',
              status: 'completed',
              conclusion: 'success',
              headSha: 'pr',
              headRepository: REPO,
              runAttempt: 1,
            },
          ],
        });

  it('asks for the latest attempt jobs and reuses', () => {
    const calls: string[] = [];
    const v = resolveVerdict(
      {
        git,
        gh: (a) => {
          calls.push(a.join(' '));
          return gh(a);
        },
      },
      { repo: REPO, runId: 99 },
    );
    expect(v).toMatchObject({ reuse: true, runId: 10 });
    expect(calls.some((c) => c.includes('runs/10/attempts/1/jobs'))).toBe(true);
  });

  it('does not reuse on an API error', () => {
    const v = resolveVerdict(
      {
        git,
        gh: () => {
          throw new Error('HTTP 502');
        },
      },
      { repo: REPO, runId: 99 },
    );
    expect(v.reuse).toBe(false);
    expect(v.reason).toMatch(/lookup failed: HTTP 502/);
  });

  it('does not reuse when the run list is truncated or unparsable', () => {
    const trunc = (a: string[]) =>
      a.some((x) => x.includes('/jobs')) ? '' : JSON.stringify({ total: 300, runs: [] });
    expect(resolveVerdict({ git, gh: trunc }, { repo: REPO, runId: 99 }).reuse).toBe(false);
    expect(resolveVerdict({ git, gh: () => 'not json' }, { repo: REPO, runId: 99 }).reuse).toBe(
      false,
    );
  });
});

describe('deployRunProblem', () => {
  const ok = { head_sha: 'abc', conclusion: 'success', path: CI_WORKFLOW_PATH, event: 'push' };
  it('accepts a successful ci.yml push run for the sha', () => {
    expect(deployRunProblem(ok, 'abc')).toBeNull();
    expect(
      deployRunProblem(
        { ...ok, path: `${CI_WORKFLOW_PATH}@refs/heads/main`, head_branch: 'main' },
        'abc',
      ),
    ).toBeNull();
  });
  it('rejects another sha, a red run, another workflow and a non-push event', () => {
    expect(deployRunProblem(ok, 'def')).toMatch(/not for/);
    expect(deployRunProblem({ ...ok, conclusion: 'failure' }, 'abc')).toMatch(/did not succeed/);
    expect(deployRunProblem({ ...ok, path: '.github/workflows/evil.yml' }, 'abc')).toMatch(
      /not \.github/,
    );
    expect(deployRunProblem({ ...ok, path: undefined }, 'abc')).not.toBeNull();
    expect(
      deployRunProblem(
        { ...ok, path: '.github/workflows/ci.yml@x.yml', head_branch: 'x.yml' },
        'abc',
      ),
    ).not.toBeNull();
    expect(
      deployRunProblem({ ...ok, path: '.github/workflows/ci.yml@x.yml' }, 'abc'),
    ).not.toBeNull();
    expect(deployRunProblem({ ...ok, event: 'pull_request' }, 'abc')).toMatch(/not a push/);
  });
});

describe('gateProblems', () => {
  const needs = (over: Record<string, string> = {}, outputs?: Record<string, string>) =>
    Object.fromEntries(
      ['lane', 'secrets', 'check', 'e2e', 'worker'].map((n) => [
        n,
        { result: over[n] ?? 'success', ...(n === 'lane' && outputs ? { outputs } : {}) },
      ]),
    );
  const affected = {
    full: 'false',
    browser: 'false',
    camera: 'false',
    wallets: 'false',
    sdk: 'false',
  };
  it('passes when everything succeeded', () => {
    expect(gateProblems(needs(), false)).toEqual([]);
  });
  it('fails on any failure, cancellation or skip without a reuse', () => {
    expect(gateProblems(needs({ e2e: 'failure' }), false)).toEqual(['e2e: failure']);
    expect(gateProblems(needs({ check: 'skipped' }), false)).toEqual(['check: skipped']);
    expect(gateProblems(needs({ check: 'cancelled' }), true)).toEqual(['check: cancelled']);
  });
  it('lets heavy jobs be skipped on a reuse, but never lane or secrets', () => {
    expect(gateProblems(needs({ check: 'skipped', e2e: 'skipped' }), true)).toEqual([]);
    expect(gateProblems(needs({ lane: 'skipped' }), true)).toEqual(['lane: skipped']);
    expect(gateProblems(needs({ secrets: 'skipped' }), true)).toEqual(['secrets: skipped']);
    expect(gateProblems(needs({ lane: 'failure' }), true)).toEqual(['lane: failure']);
  });
  it('lets only a path-gated job whose output is false be skipped on an affected lane', () => {
    expect(gateProblems(needs({ e2e: 'skipped' }, affected), false)).toEqual([]);
    expect(
      gateProblems(needs({ e2e: 'skipped' }, { ...affected, browser: 'true' }), false),
    ).toEqual(['e2e: skipped']);
    expect(gateProblems(needs({ e2e: 'skipped' }, { full: 'false' }), false)).toEqual([
      'e2e: skipped',
    ]);
    expect(gateProblems(needs({ e2e: 'failure' }, affected), false)).toEqual(['e2e: failure']);
    expect(gateProblems(needs({ e2e: 'cancelled' }, affected), false)).toEqual(['e2e: cancelled']);
  });
  it('never lets an always-run job be skipped on an affected lane', () => {
    for (const job of ['check', 'worker', 'secrets'])
      expect(gateProblems(needs({ [job]: 'skipped' }, affected), false)).toEqual([
        `${job}: skipped`,
      ]);
  });
  it('treats a full lane, or no full output, as everything must succeed', () => {
    expect(gateProblems(needs({ e2e: 'skipped' }, { ...affected, full: 'true' }), false)).toEqual([
      'e2e: skipped',
    ]);
    expect(gateProblems(needs({ e2e: 'skipped' }, {}), false)).toEqual(['e2e: skipped']);
  });
});

describe('resolveBase', () => {
  const sha = (c: string) => c.repeat(40);
  const git = {
    mergeBaseWithMain: () => sha('c'),
    parent: () => sha('d'),
    deployedTag: () => undefined as string | undefined,
    isAncestorOfHead: () => false,
  };
  const ZEROS = '0'.repeat(40);
  it('uses the base of a pull request', () => {
    const input = {
      eventName: 'pull_request',
      ref: 'refs/pull/1/merge',
      prBaseSha: sha('b'),
      before: sha('e'),
    };
    expect(resolveBase(input, git)).toBe(sha('b'));
  });
  it('uses the merge base with main on a land push, whatever before says', () => {
    for (const before of [sha('e'), ZEROS, undefined]) {
      expect(resolveBase({ eventName: 'push', ref: 'refs/heads/land/sweep-17', before }, git)).toBe(
        sha('c'),
      );
    }
  });
  it('uses the previous tip on main and release pushes', () => {
    for (const ref of ['refs/heads/main', 'refs/heads/release']) {
      expect(resolveBase({ eventName: 'push', ref, before: sha('e') }, git)).toBe(sha('e'));
    }
  });
  it('falls back to HEAD^ when before is all zeros or empty', () => {
    expect(resolveBase({ eventName: 'push', ref: 'refs/heads/main', before: ZEROS }, git)).toBe(
      sha('d'),
    );
    expect(resolveBase({ eventName: 'push', ref: 'refs/heads/main', before: '' }, git)).toBe(
      sha('d'),
    );
  });
  it('uses the deployed/production commit on main when it is an ancestor of HEAD', () => {
    const deployed = { ...git, deployedTag: () => sha('a'), isAncestorOfHead: () => true };
    expect(
      resolveBase({ eventName: 'push', ref: 'refs/heads/main', before: sha('e') }, deployed),
    ).toBe(sha('a'));
    expect(
      resolveBase({ eventName: 'push', ref: 'refs/heads/main', before: ZEROS }, deployed),
    ).toBe(sha('a'));
  });
  it('uses before when the tag is missing', () => {
    const missing = { ...git, deployedTag: () => undefined, isAncestorOfHead: () => true };
    expect(
      resolveBase({ eventName: 'push', ref: 'refs/heads/main', before: sha('e') }, missing),
    ).toBe(sha('e'));
  });
  it('uses before when the tag exists but is not an ancestor of HEAD', () => {
    const diverged = { ...git, deployedTag: () => sha('a'), isAncestorOfHead: () => false };
    expect(
      resolveBase({ eventName: 'push', ref: 'refs/heads/main', before: sha('e') }, diverged),
    ).toBe(sha('e'));
  });
  it('rejects anything that is not a 40-hex sha', () => {
    const land = { eventName: 'push', ref: 'refs/heads/land/x' };
    expect(() => resolveBase(land, { ...git, mergeBaseWithMain: () => '' })).toThrow(
      /not a commit sha/,
    );
    expect(() => resolveBase(land, { ...git, mergeBaseWithMain: () => 'HEAD^' })).toThrow();
    expect(() =>
      resolveBase({ eventName: 'push', ref: 'refs/heads/main', before: 'prevtip' }, git),
    ).toThrow();
    expect(() =>
      resolveBase({ eventName: 'pull_request', ref: 'r', prBaseSha: 'abc' }, git),
    ).toThrow();
  });
});
