// Decides whether a push to main may reuse the full `ci` verdict of an earlier run with the same tree. Used by the `lane` job.
//   node tools/ci-reuse-verdict.ts      prints reuse=true|false, reason=..., run_id=... for $GITHUB_OUTPUT; always exits 0
// Fails closed: anything short of a completed, successful, full run of this repo's own ci.yml on an identical tree is reuse=false.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export const CI_WORKFLOW_PATH = '.github/workflows/ci.yml';

/**
 * Jobs that only run, and only succeed, in a full run, with their matrix size (1: no matrix, the bare name).
 * A matrix leg is named `family (1)` .. `family (n)`. tools/ci-reuse-verdict.test.ts checks these against ci.yml.
 */
export const FULL_JOBS: Record<string, number> = {
  lane: 1,
  secrets: 1,
  check: 1,
  sdk: 1,
  e2e: 3,
  camera: 1,
  wallets: 1,
  combined: 1,
  unit: 3,
  web: 3,
  worker: 16,
  gate: 1,
};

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
  headBranch?: string | null;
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
/** The exact file, or the API's `<path>@refs/heads/<branch>` / `<path>@<sha>` form: never a sibling such as `ci.yml@x.yml`. */
const isCiWorkflow = (path: string, run: { branch?: string | null; sha?: string | null } = {}) =>
  path === CI_WORKFLOW_PATH ||
  (!!run.branch && path === `${CI_WORKFLOW_PATH}@refs/heads/${run.branch}`) ||
  (!!run.sha && path === `${CI_WORKFLOW_PATH}@${run.sha}`);
const legNames = (family: string, size: number) =>
  size === 1 ? [family] : Array.from({ length: size }, (_, i) => `${family} (${i + 1})`);

/** The first reason these jobs are not a full, green run: every leg exactly once, each a success, no extra legs. */
function notFull(jobs: VerdictJob[]): string | null {
  for (const [family, size] of Object.entries(FULL_JOBS)) {
    const expected = legNames(family, size);
    for (const name of expected) {
      const found = jobs.filter((j) => j.name === name);
      if (found.length === 0) return `${name} did not run`;
      const [only] = found;
      if (!only || found.length > 1) return `${name} appears ${found.length} times`;
      if (only.conclusion !== 'success') return `${name} is ${only.conclusion ?? 'unfinished'}`;
    }
    const extra = jobs.find((j) => j.name.startsWith(`${family} (`) && !expected.includes(j.name));
    if (extra) return `unexpected job ${extra.name}`;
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
    .filter(
      (r) =>
        r.headRepository === input.repo &&
        isCiWorkflow(r.path, { branch: r.headBranch, sha: r.headSha }) &&
        r.event === 'push',
    );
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
    const missing = notFull(run.jobs);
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
          '{total: .total_count, runs: [.workflow_runs[] | {id, name, path, event, status, conclusion, headSha: .head_sha, headBranch: .head_branch, headRepository: .head_repository.full_name, runAttempt: .run_attempt}]}',
        ]),
      ) as { total: number; runs: Omit<VerdictRun, 'jobs' | 'jobsAttempt'>[] };
      if (listed.total > listed.runs.length)
        throw new Error(`more than ${listed.runs.length} runs for ${sha}`);
      const runs = listed.runs.map((r): VerdictRun => {
        const settled =
          r.status === 'completed' &&
          r.conclusion === 'success' &&
          r.event === 'push' &&
          isCiWorkflow(r.path, { branch: r.headBranch, sha: r.headSha }) &&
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

export interface DeployRun {
  head_sha?: string;
  head_branch?: string | null;
  conclusion?: string | null;
  path?: string;
  event?: string;
}

/** Why deploy.yml must not trust this workflow_run, or null. The name alone never identifies ci.yml. */
export function deployRunProblem(run: DeployRun, sha: string): string | null {
  if (run.head_sha !== sha) return `ci run is not for ${sha}`;
  if (run.conclusion !== 'success') return 'ci run did not succeed';
  if (!isCiWorkflow(run.path ?? '', { branch: run.head_branch, sha: run.head_sha }))
    return `run is workflow ${run.path ?? 'unknown'}, not ${CI_WORKFLOW_PATH}`;
  if (run.event !== 'push') return `ci run is a ${run.event ?? 'unknown'} run, not a push`;
  return null;
}

/** The jobs an affected-lane run skips when their lane output is false (tools/ci-paths.ts). Everything else always runs. */
export const PATH_GATED: Record<string, string> = {
  e2e: 'browser',
  camera: 'camera',
  wallets: 'wallets',
  sdk: 'sdk',
};

export interface GateNeed {
  result: string;
  outputs?: Record<string, string>;
}

/**
 * Why `gate` fails, one line per job. A skipped heavy job is fine on a reuse (lane and secrets always run), and on an
 * affected lane (lane output full=false) only for a path-gated job whose output is exactly false. Anything else,
 * including a missing or unreadable full output, is a full lane: every job must have succeeded.
 */
export function gateProblems(needs: Record<string, GateNeed>, reuse: boolean): string[] {
  const outputs = needs.lane?.outputs ?? {};
  const affected = outputs.full === 'false';
  return Object.entries(needs)
    .filter(([name, n]) => {
      if (n.result === 'success') return false;
      if (reuse && n.result === 'skipped' && !['lane', 'secrets'].includes(name)) return false;
      const output = PATH_GATED[name];
      return !(affected && n.result === 'skipped' && output && outputs[output] === 'false');
    })
    .map(([name, n]) => `${name}: ${n.result}`);
}

export interface BaseInput {
  eventName: string;
  /** GITHUB_REF, e.g. refs/heads/land/sweep-17. */
  ref: string;
  prBaseSha?: string;
  /** github.event.before: the branch's previous tip; all zeros on a first push. */
  before?: string;
}

const isZeros = (sha: string | undefined) => !sha || /^0+$/.test(sha);

/**
 * The ref the base-relative checks (migrations, OpenAPI, print ids, changelog) compare with.
 * A PR: its base. A land/** push: where it left main, since its PR run is skipped and nothing else compares it with main.
 * Any other push: the deployed/production commit when it is an ancestor of HEAD (a red or replaced main run must not
 * leave its changes unchecked), else the previous tip, or HEAD^ when there is none.
 */
export function resolveBase(
  input: BaseInput,
  git: {
    mergeBaseWithMain: () => string;
    parent: () => string;
    /** The commit of tag deployed/production, or undefined when the tag is missing. */
    deployedTag: () => string | undefined;
    isAncestorOfHead: (sha: string) => boolean;
  },
): string {
  const tag = git.deployedTag();
  const deployed = tag && git.isAncestorOfHead(tag) ? tag : undefined;
  const sha =
    input.eventName === 'pull_request' && !isZeros(input.prBaseSha)
      ? (input.prBaseSha as string)
      : input.eventName === 'push' && input.ref.startsWith('refs/heads/land/')
        ? git.mergeBaseWithMain()
        : (deployed ?? (isZeros(input.before) ? git.parent() : (input.before as string)));
  // An empty or odd value would make the base-ref checks pass vacuously.
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`base is not a commit sha: "${sha}"`);
  return sha;
}

function main() {
  if (process.argv[2] === 'base') {
    const out = (args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    console.log(
      resolveBase(
        {
          eventName: process.env.EVENT_NAME ?? '',
          ref: process.env.GITHUB_REF ?? '',
          prBaseSha: process.env.PR_BASE_SHA,
          before: process.env.BEFORE,
        },
        {
          mergeBaseWithMain: () => out(['merge-base', 'HEAD', 'origin/main']),
          parent: () => out(['rev-parse', 'HEAD^']),
          deployedTag: () => {
            try {
              return out(['rev-parse', '-q', '--verify', 'refs/tags/deployed/production^{commit}']);
            } catch {
              return undefined;
            }
          },
          isAncestorOfHead: (sha) => {
            try {
              execFileSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], {
                stdio: 'ignore',
              });
              return true;
            } catch {
              return false;
            }
          },
        },
      ),
    );
    return;
  }
  if (process.argv[2] === 'gate') {
    const problems = gateProblems(
      JSON.parse(process.env.NEEDS ?? '{}'),
      process.env.REUSE === 'true',
    );
    if (Object.keys(JSON.parse(process.env.NEEDS ?? '{}')).length === 0) problems.push('no needs');
    for (const p of problems) console.log(p);
    const lane = (JSON.parse(process.env.NEEDS ?? '{}') as Record<string, GateNeed>).lane;
    console.log(
      process.env.REUSE === 'true'
        ? 'reused a full verdict'
        : lane?.outputs?.full === 'false'
          ? 'ran the affected lane'
          : 'ran in full',
    );
    process.exit(problems.length ? 1 : 0);
  }
  if (process.argv[2] === 'deploy-run') {
    const problem = deployRunProblem(
      JSON.parse(readFileSync(0, 'utf8')) as DeployRun,
      process.argv[3] ?? '',
    );
    if (problem) {
      console.error(problem);
      process.exit(1);
    }
    return;
  }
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

if (import.meta.main) main();
