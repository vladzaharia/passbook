// `OrgActor.unscoped(userId)` reads memberships with no org sign-on fence. Only code that holds no request session
// may build one: `src/worker/jobs/`, `src/worker/workflows/` and cron. Run in `npm run check:rules`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { stripComments } from './authority-scope-statements.ts';

const root = resolve(import.meta.dirname, '..');
const ALLOWED = [/^src\/worker\/jobs\//, /^src\/worker\/workflows\//, /(^|\/)cron[\w-]*\.ts$/];
const DEFINITION = 'src/worker/modules/orgs/org-actor.ts';
/** Reviewed exceptions: job code that lives in a module. Every entry needs a reason. */
const ALLOWED_FILES: Record<string, string> = {
  'src/worker/modules/wallet-providers/wallet-reissue-starter.ts':
    'Re-proves the user who started a queued bulk reissue; called from job handlers only (a job holds no session).',
};
const TEST_FILE = /\.test\.tsx?$/;
const UNSCOPED = /\bOrgActor\s*\.\s*unscoped\b|\.unscoped\s*\(/;

/** Whether `text` (the source of repo-relative `path`) builds an unscoped actor where it may not. */
export function buildsUnscopedActor(path: string, text: string): boolean {
  if (TEST_FILE.test(path) || path === DEFINITION || path in ALLOWED_FILES) return false;
  if (ALLOWED.some((pattern) => pattern.test(path))) return false;
  return UNSCOPED.test(stripComments(text).text);
}

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(name)) yield path;
  }
}

if (import.meta.main) {
  const bad: string[] = [];
  for (const file of sources(join(root, 'src/worker'))) {
    const path = relative(root, file).split('\\').join('/');
    if (buildsUnscopedActor(path, readFileSync(file, 'utf8'))) bad.push(path);
  }
  if (bad.length) {
    console.error(
      `OrgActor.unscoped is for jobs, workflows and cron only. Use orgActorOf(auth) in:\n${bad.map((f) => `  ${f}`).join('\n')}`,
    );
    process.exit(1);
  }
}
