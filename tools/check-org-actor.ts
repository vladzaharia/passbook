// `OrgActor.unscoped(userId)` reads memberships with no org sign-on fence. Only code that holds no request session
// may build one: the exact files in `ALLOWED_FILES`. Run in `npm run check:rules`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { stripComments } from './authority-scope-statements.ts';

const root = resolve(import.meta.dirname, '..');
const DEFINITION = 'src/worker/modules/orgs/org-actor.ts';
/** Reviewed exceptions, exact paths only: job handlers, which hold no session. Every entry needs a reason. */
const ALLOWED_FILES: Record<string, string> = {
  'src/worker/modules/wallet-providers/wallet-reissue-job.ts':
    'handleWalletReissue (a queued job) builds the starter actor it re-proves.',
  'src/worker/modules/prints/jobs.ts':
    'handlePrintsBulk (a queued job) builds the starter actor it re-proves.',
};
const TEST_FILE = /\.test\.tsx?$/;
/**
 * Any `unscoped` token (call, destructure, optional or bang call, `.call`, bracket or template access, alias), a literal
 * null or undefined scope, a literal passed to `orgActorOf`, a cast to `OrgActor`, or a spread of an actor value.
 */
const FORBIDDEN = [
  /\bunscoped\b/,
  /['"]?\bscopeOrg\b['"]?\s*:\s*(null|undefined)\b/,
  /\borgActorOf\s*\(\s*\{/,
  /\bas\s+(unknown\s+as\s+)?OrgActor\b/,
  /(?<![\w$])<\s*OrgActor\s*>/,
];
/** A spread of an `…actor` value itself (not a member or call result); checked only in files that handle an `OrgActor` (other modules have unrelated actors). */
const ACTOR_SPREAD = /\.\.\.\s*(?:\w+\.)*\w*[aA]ctor\b(?![.(\[?!])/;
const HANDLES_ORG_ACTOR = /\b(OrgActor|orgActorOf)\b/;

/** Whether `text` (the source of repo-relative `path`) builds an unscoped actor where it may not. */
export function buildsUnscopedActor(path: string, text: string): boolean {
  if (TEST_FILE.test(path) || path === DEFINITION || path in ALLOWED_FILES) return false;
  const code = stripComments(text).text;
  if (FORBIDDEN.some((pattern) => pattern.test(code))) return true;
  return HANDLES_ORG_ACTOR.test(code) && ACTOR_SPREAD.test(code);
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
      `OrgActor.unscoped is for the reviewed job handlers only. Use orgActorOf(session) in:\n${bad.map((f) => `  ${f}`).join('\n')}`,
    );
    process.exit(1);
  }
}
