// Auxiliary Workers (every folder under workers/) for .github/workflows/deploy.yml. Docs: docs/operations.md, Automatic deploys.
//   node tools/deploy-workers.ts list                   folder names, one per line
//   node tools/deploy-workers.ts check [--secrets]      config guard for every folder, the workflow covers them; --secrets also needs Cloudflare creds
//   node tools/deploy-workers.ts changed <name> <sha>   exit 0 when something that affects it changed since <sha> (empty sha: yes)
//   node tools/deploy-workers.ts database <name>        its D1 database_names, one per line, or nothing
//   node tools/deploy-workers.ts current <name>         the version id serving now, or `none` (first deploy)
//   node tools/deploy-workers.ts verify <name> <file>   after deploy: prints the new version id; fails unless it serves at 100%
//   node tools/deploy-workers.ts tails <script>...      after deploy: fails unless each live script has the alerts tail consumer
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  configProblems,
  currentVersionId,
  deployedVersionId,
  deployOrder,
  mainTailProblems,
  missingTail,
  readAuxConfig,
  readMainFacts,
  servesAtFull,
  triggerPaths,
  workerFolders,
} from './lib/aux-workers.ts';
import { missingSecrets } from './lib/deploy-plan.ts';

const root = resolve(import.meta.dirname, '..');
const [cmd, name, arg] = process.argv.slice(2);
const wrangler = (...a: string[]) =>
  execFileSync('npx', ['wrangler', ...a], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
const configArg = (n: string) => `workers/${n}/wrangler.jsonc`;
const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
const known = (n: string | undefined): string =>
  n && workerFolders(root).includes(n) ? n : fail(`Unknown Worker: ${n}`);

if (cmd === 'list') {
  const configs = Object.fromEntries(
    workerFolders(root).map((n) => [
      n,
      existsSync(resolve(root, configArg(n))) ? readAuxConfig(root, n) : {},
    ]),
  );
  console.log(deployOrder(configs).join('\n'));
} else if (cmd === 'check') {
  const problems: string[] = [];
  const mainFacts = readMainFacts(root);
  problems.push(...mainTailProblems(mainFacts));
  for (const folder of workerFolders(root)) {
    if (!existsSync(resolve(root, configArg(folder)))) {
      problems.push(`workers/${folder}: no wrangler.jsonc.`);
      continue;
    }
    const config = readAuxConfig(root, folder);
    problems.push(
      ...configProblems(folder, config, mainFacts).map((p) => `workers/${folder}: ${p}`),
    );
    const required = config.secrets?.required ?? [];
    // A Worker with no required secret has nothing to list, and one not deployed yet cannot be asked.
    if (process.argv.includes('--secrets') && problems.length === 0 && required.length > 0) {
      const listed = wrangler('secret', 'list', '--format', 'json', '--config', configArg(folder));
      const missing = missingSecrets(required, listed);
      if (missing.length > 0)
        problems.push(
          `workers/${folder}: missing secret(s) ${missing.join(', ')}. Set each with: npx wrangler secret put <NAME> --config ${configArg(folder)}. Every production deploy stops until then; see docs/operations.md, Automatic deploys, "Adding an auxiliary Worker".`,
        );
    }
  }
  const workflow = readFileSync(resolve(root, '.github/workflows/deploy.yml'), 'utf8');
  if (!workflow.includes('tools/deploy-workers.ts list'))
    problems.push(
      '.github/workflows/deploy.yml does not deploy `tools/deploy-workers.ts list`, so workers/* is not covered.',
    );
  if (problems.length > 0)
    fail(`Auxiliary Workers not deployable:\n${problems.map((p) => `- ${p}`).join('\n')}`);
} else if (cmd === 'changed') {
  const folder = known(name);
  if (!arg) process.exit(0);
  try {
    const out = execFileSync(
      'git',
      ['diff', '--name-only', arg, 'HEAD', '--', ...triggerPaths(root, folder)],
      {
        cwd: root,
        encoding: 'utf8',
      },
    );
    process.exit(out.trim() ? 0 : 1);
  } catch {
    process.exit(0); // cannot tell: deploy
  }
} else if (cmd === 'database') {
  const names = (readAuxConfig(root, known(name)).d1_databases ?? []).flatMap((d) =>
    d.database_name ? [d.database_name] : [],
  );
  console.log(names.join('\n'));
} else if (cmd === 'current') {
  const folder = known(name);
  try {
    const list = wrangler('deployments', 'list', '--json', '--config', configArg(folder));
    console.log(currentVersionId(list) ?? 'none');
  } catch {
    console.log('none');
  }
} else if (cmd === 'verify') {
  const folder = known(name);
  const id = deployedVersionId(arg && existsSync(arg) ? readFileSync(arg, 'utf8') : '');
  if (!id) fail(`${folder}: no version id in the deploy output.`);
  const list = wrangler('deployments', 'list', '--json', '--config', configArg(folder));
  if (!servesAtFull(list, id as string)) fail(`${folder}: version ${id} is not serving at 100%.`);
  console.log(id);
} else if (cmd === 'tails') {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!account || !token) fail('tails needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.');
  const bad: string[] = [];
  for (const script of process.argv.slice(3)) {
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${script}/script-settings`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    const body = (await res.json().catch(() => ({}))) as {
      result?: Parameters<typeof missingTail>[0];
    };
    if (!res.ok || missingTail(body.result ?? {})) bad.push(script);
    else console.log(`${script}: tail consumer alerts`);
  }
  if (bad.length > 0)
    fail(
      `No alerts tail consumer on: ${bad.join(', ')}. Redeploy it with tail_consumers set (wrangler deploy --first for the main Worker).`,
    );
} else {
  fail(
    'usage: deploy-workers.ts list | check [--secrets] | changed <name> <sha> | current <name> | database <name> | verify <name> <file> | tails <script>...',
  );
}
