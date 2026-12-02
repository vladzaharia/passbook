// Auxiliary Workers (every folder under workers/) for .github/workflows/deploy.yml. Docs: docs/operations.md, Automatic deploys.
//   node tools/deploy-workers.ts list                   folder names, one per line
//   node tools/deploy-workers.ts check [--secrets]      config guard for every folder, the workflow covers them; --secrets also needs Cloudflare creds
//   node tools/deploy-workers.ts changed <name> <sha>   exit 0 when something that affects it changed since <sha> (empty sha: yes)
//   node tools/deploy-workers.ts database <name>        its D1 database_name, or nothing
//   node tools/deploy-workers.ts verify <name> <file>   after deploy: prints the new version id; fails unless it serves at 100%
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  configProblems,
  deployedVersionId,
  readAuxConfig,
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
  console.log(workerFolders(root).join('\n'));
} else if (cmd === 'check') {
  const problems: string[] = [];
  for (const folder of workerFolders(root)) {
    if (!existsSync(resolve(root, configArg(folder)))) {
      problems.push(`workers/${folder}: no wrangler.jsonc.`);
      continue;
    }
    const config = readAuxConfig(root, folder);
    problems.push(...configProblems(folder, config).map((p) => `workers/${folder}: ${p}`));
    if (process.argv.includes('--secrets') && problems.length === 0) {
      const listed = wrangler('secret', 'list', '--format', 'json', '--config', configArg(folder));
      const missing = missingSecrets(config.secrets?.required ?? [], listed);
      if (missing.length > 0)
        problems.push(
          `workers/${folder}: set with wrangler secret put --config ${configArg(folder)}: ${missing.join(', ')}`,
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
  console.log(readAuxConfig(root, known(name)).d1_databases?.[0]?.database_name ?? '');
} else if (cmd === 'verify') {
  const folder = known(name);
  const id = deployedVersionId(arg && existsSync(arg) ? readFileSync(arg, 'utf8') : '');
  if (!id) fail(`${folder}: no version id in the deploy output.`);
  const list = wrangler('deployments', 'list', '--json', '--config', configArg(folder));
  if (!servesAtFull(list, id as string)) fail(`${folder}: version ${id} is not serving at 100%.`);
  console.log(id);
} else {
  fail(
    'usage: deploy-workers.ts list | check [--secrets] | changed <name> <sha> | database <name> | verify <name> <file>',
  );
}
