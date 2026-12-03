// Decides whether a push to main may reuse the full `ci` verdict of an earlier run with the same tree. Used by the `lane` job.
//   node tools/ci-reuse-verdict.ts      prints reuse=true|false, reason=..., run_id=... for $GITHUB_OUTPUT; always exits 0
// Fails closed: anything short of a completed, successful, full run of this repo's own ci.yml on an identical tree is reuse=false.
import { execFileSync } from 'node:child_process';

export const CI_WORKFLOW_PATH = '.github/workflows/ci.yml';

/** Jobs that only run, and only succeed, in a full run. A job family also matches its matrix legs, `name (1)`. */
export const FULL_JOBS = [
  'lane',
  'secrets',
  'check',
  'sdk',
  'e2e',
  'camera',
  'wallets',
  'combined',
  'coverage-node',
  'coverage-node-merge',
  'coverage-worker',
  'coverage-worker-merge',
  'gate',
] as const;

export interface VerdictJob {
  name: string;
  conclusion: string | null;
}

export interface VerdictRun {
  id: number;
  name: string;
  path: string;
  event: string;
  status: string;
  conclusion: string | null;
  headSha: string;
  headRepository: string | null;
  /** Latest attempt of the run; status and conclusion describe that attempt. */
  runAttempt: number;
  /** Jobs of one attempt, or null when not fetched. */
  jobs: VerdictJob[] | null;
  jobsAttempt: number | null;
}

export interface VerdictCandidate {
  sha: string;
  tree: string;
  runs: VerdictRun[];
}

export interface VerdictInput {
  repo: string;
  currentRunId: number;
  headTree: string;
  candidates: VerdictCandidate[];
}

export interface Verdict {
  reuse: boolean;
  reason: string;
  runId?: number;
}

const no = (reason: string): Verdict => ({ reuse: false, reason });
const isCiWorkflow = (path: string) =>
  path === CI_WORKFLOW_PATH || path.startsWith(`${CI_WORKFLOW_PATH}@`);
const inFamily = (job: string, family: string) => job === family || job.startsWith(`${family} (`);

function missingFullJob(jobs: VerdictJob[]): string | null {
  for (const family of FULL_JOBS) {
    const legs = jobs.filter((j) => inFamily(j.name, family));
    if (legs.length === 0) return `${family} did not run`;
    const bad = legs.find((j) => j.conclusion !== 'success');
    if (bad) return `${bad.name} is ${bad.conclusion ?? 'unfinished'}`;
  }
  return null;
}

export function decide(input: VerdictInput): Verdict {
  const matching = input.candidates.filter((c) => c.tree === input.headTree);
  if (matching.length === 0) return no('no commit with the same tree has a ci run');
  const runs = matching
    .flatMap((c) => c.runs.map((r) => ({ ...r, sha: c.sha })))
    .filter((r) => r.id !== input.currentRunId && r.headSha === r.sha)
    // Never a fork, never another workflow (the name alone proves nothing), and only push runs: a pull_request run
    // checks out refs/pull/N/merge with that ref's own ci.yml, so it says nothing about the tree of its head sha.
    .filter((r) => r.headRepository === input.repo && isCiWorkflow(r.path) && r.event === 'push');
  if (runs.length === 0) return no('no ci run from this repository on a matching tree');
  if (runs.some((r) => r.status !== 'completed'))
    return no('a ci run on a matching tree is not finished');

  // One red run on this tree outweighs any green one: a green re-run elsewhere does not clear it.
  const red = runs.find((r) => r.conclusion !== 'success');
  if (red)
    return no(`ci run ${red.id} on a matching tree concluded ${red.conclusion ?? 'unknown'}`);

  let why = 'no successful ci run on a matching tree';
  for (const run of runs) {
    // Only the latest attempt counts: jobs of an earlier attempt prove nothing about a re-run.
    if (!run.jobs || run.jobsAttempt !== run.runAttempt) {
      why = `ci run ${run.id} has no jobs for its latest attempt`;
      continue;
    }
    const missing = missingFullJob(run.jobs);
    if (missing) {
      why = `ci run ${run.id} is not a full run: ${missing}`;
      continue;
    }
    return { reuse: true, reason: `full ci run ${run.id} on an identical tree`, runId: run.id };
  }
  return no(why);
}

export interface Deps {
  git: (args: string[]) => string;
  gh: (args: string[]) => string;
}

const lines = (text: string) => text.split('\n').filter(Boolean);

/** Gathers the candidates (HEAD and its parents), then decides. Any error means no reuse. */
export function resolveVerdict(deps: Deps, env: { repo: string; runId: number }): Verdict {
  try {
    const shas = [
      ...new Set(
        (lines(deps.git(['rev-list', '--parents', '-n', '1', 'HEAD']))[0] ?? '')
          .split(' ')
          .filter(Boolean),
      ),
    ];
    if (shas.length === 0) return no('cannot read HEAD');
    const headTree = deps.git(['rev-parse', 'HEAD^{tree}']).trim();
    const candidates: VerdictCandidate[] = shas.map((sha) => {
      const tree = deps.git(['rev-parse', `${sha}^{tree}`]).trim();
      if (tree !== headTree) return { sha, tree, runs: [] };
      const listed = JSON.parse(
        deps.gh([
          'api',
          `repos/${env.repo}/actions/runs?head_sha=${sha}&per_page=100`,
          '--jq',
          '{total: .total_count, runs: [.workflow_runs[] | {id, name, path, event, status, conclusion, headSha: .head_sha, headRepository: .head_repository.full_name, runAttempt: .run_attempt}]}',
        ]),
      ) as { total: number; runs: Omit<VerdictRun, 'jobs' | 'jobsAttempt'>[] };
      if (listed.total > listed.runs.length)
        throw new Error(`more than ${listed.runs.length} runs for ${sha}`);
      const runs = listed.runs.map((r): VerdictRun => {
        const settled =
          r.status === 'completed' &&
          r.conclusion === 'success' &&
          r.event === 'push' &&
          isCiWorkflow(r.path) &&
          r.headRepository === env.repo;
        if (!settled) return { ...r, jobs: null, jobsAttempt: null };
        const out = deps.gh([
          'api',
          '--paginate',
          `repos/${env.repo}/actions/runs/${r.id}/attempts/${r.runAttempt}/jobs?per_page=100`,
          '--jq',
          '.jobs[] | {name, conclusion}',
        ]);
        return {
          ...r,
          jobs: lines(out).map((l) => JSON.parse(l) as VerdictJob),
          jobsAttempt: r.runAttempt,
        };
      });
      return { sha, tree, runs };
    });
    return decide({ repo: env.repo, currentRunId: env.runId, headTree, candidates });
  } catch (error) {
    return no(`lookup failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

if (import.meta.main) {
  const run = (cmd: string) => (args: string[]) =>
    execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const verdict = resolveVerdict(
    { git: run('git'), gh: run('gh') },
    { repo: process.env.GITHUB_REPOSITORY ?? '', runId: Number(process.env.GITHUB_RUN_ID ?? 0) },
  );
  console.log(`reuse=${verdict.reuse}`);
  console.log(`reason=${verdict.reason.replace(/[\r\n]+/g, ' ')}`);
  if (verdict.runId) console.log(`run_id=${verdict.runId}`);
  console.error(`ci reuse: ${verdict.reuse} (${verdict.reason})`);
}
