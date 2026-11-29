// Scan race interceptors match a comment tag (`scan/race-tags.ts`, `platform/race-tag.ts`), never SQL text: a rewrite of a statement
// must not silently disarm a race. Run in `npm run check:rules`. A line that inspects SQL for another reason
// (a shape assertion, a recorder) carries `// sql-shape`.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';

const root = resolve(import.meta.dirname, '..');
const WORKER = 'src/worker';
// Test files here build race interceptors; the other modules' SQL-text recorders and fences are out of scope.
const RACE_DIRS = [
  'src/worker/modules/scan/',
  'src/worker/modules/templates/',
  'src/worker/platform/',
];
const TAG_FILES = ['src/worker/modules/scan/race-tags.ts', 'src/worker/platform/race-tag.ts'];
const TEST_FILE = /(?:\.test|-fixtures?|-fixture|-test-fixtures)\.ts$/;
const MACHINERY = /new Proxy\(|interceptBatches\(|raceFence\(|afterCandidateRead\(/;
const SQL_NAME = String.raw`\w*(?:[sS]ql|SQL|[tT]ext|[qQ]uery|[sS]tatement|[sS]tmt|[pP]repared)\w*`;
const METHOD = String.raw`\.\s*(?:includes|startsWith|endsWith|match|search|test|replace)\s*\(`;
const MATCHERS = [
  new RegExp(String.raw`\b${SQL_NAME}${METHOD}\s*(?!\s*(?:RACE_|\w*[tT]ag\b))`),
  new RegExp(String.raw`/[^/\n]+/[a-z]*\.test\(\s*\w*${SQL_NAME}`, 'i'),
  new RegExp(String.raw`\b${SQL_NAME}\s*\)\s*\.\s*(?:includes|match)\(`),
];

const EXPORT = /^export const (RACE_\w+) = '([^']*)'/gm;

/** Every exported tag with its value, from the tag files. */
export function tagsOf(files: Record<string, string>): { name: string; value: string }[] {
  return Object.values(files).flatMap((text) =>
    [...text.matchAll(EXPORT)].map((m) => ({ name: m[1] as string, value: m[2] as string })),
  );
}

/** SQL builders in production code that take a tag or a statement text (`${RACE_X}` in a template argument, or the tag itself).
 * Where: `platform/db.ts` (`stmt`, `exactStmt`, `prepare`, `all`, `first`, `update`, `upsert`, `insertJoined`, `insertSelect`),
 * `platform/authority-include.ts` (`writePart`), `modules/scan/{repo-read-authority,scan-predicate,repo-staff,repo-lookup-backfill}.ts`
 * (`scanRead`, `withCtes`, `staffStatement`, `upsertSetting`), `modules/settings/repo.ts` (`readSystemValue`),
 * `modules/audit/repo.ts` (`auditStmt`), `modules/templates/repo-release-write.ts` (`returningId`). */
export const SOURCE_BUILDERS: ReadonlySet<string> = new Set([
  'prepare',
  'stmt',
  'exactStmt',
  'all',
  'first',
  'update',
  'upsert',
  'insertJoined',
  'insertSelect',
  'writePart',
  'scanRead',
  'withCtes',
  'staffStatement',
  'upsertSetting',
  'readSystemValue',
  'auditStmt',
  'returningId',
]);

/** Object properties that carry SQL text or a tag into a builder (`{ tag: RACE_X }`, `{ sql: `${RACE_X} ...` }`). */
const SQL_PROPS: ReadonlySet<string> = new Set(['tag', 'sql', 'ctes']);

/** Race interceptor helpers and matchers in tests. Where: `modules/scan/batch-interceptor-test-support.ts` (`beforeBatch`,
 * `afterBatch`, `beforeStatement`), `modules/scan/{act-authority,action-template-read-race,repo-undo-authority}-test-fixtures.ts`
 * (`raceGate`, `raceRaw`, `raceBatch`), `modules/templates/testing.ts` (`watchBatch`), `modules/scan/branding.test.ts` (`beforeRead`),
 * `modules/templates/release-grants.test.ts` (`raceBefore`), `racing`/`hook` and `scanWhile` (`act-stale-refusal.test.ts`) in the race tests, and `includes` for `sql.includes(RACE_X)`. */
export const TEST_HELPERS: ReadonlySet<string> = new Set([
  'beforeBatch',
  'afterBatch',
  'beforeStatement',
  'beforeRead',
  'watchBatch',
  'raceBatch',
  'raceBefore',
  'raceGate',
  'raceRaw',
  'racing',
  'scanWhile',
  'hook',
  'includes',
]);

const SQL_WORD = /\b(?:SELECT|INSERT|UPDATE|DELETE|WITH)\b/;

const calleeName = (e: ts.Expression): string =>
  ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '';

/** Walks up from a tag (or an alias of it) through templates, operands, arrays and objects to the call that receives it. */
function reaches(
  n: ts.Node,
  callees: ReadonlySet<string>,
  alias: (name: string) => void,
  sqlProps: boolean,
): boolean {
  let c = n;
  for (;;) {
    const p = c.parent;
    if (!p) return false;
    if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
      return (
        p.arguments?.includes(c as ts.Expression) === true && callees.has(calleeName(p.expression))
      );
    }
    if (sqlProps && ts.isShorthandPropertyAssignment(p) && SQL_PROPS.has(p.name.text)) return true;
    if (
      sqlProps &&
      ts.isTemplateExpression(c) &&
      (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === c))
    ) {
      return SQL_WORD.test(c.getText());
    }
    if (ts.isPropertyAccessExpression(p) && p.expression === c) c = p;
    else if (ts.isPropertyAssignment(p) && p.initializer === c) {
      if (sqlProps && SQL_PROPS.has(p.name.getText())) return true;
      c = p.parent;
    } else if (ts.isVariableDeclaration(p) || ts.isParameter(p)) {
      if (p.initializer === c && ts.isIdentifier(p.name)) alias(p.name.text);
      return false;
    } else if (
      ts.isTemplateSpan(p) ||
      ts.isTemplateExpression(p) ||
      ts.isParenthesizedExpression(p) ||
      ts.isBinaryExpression(p) ||
      ts.isConditionalExpression(p) ||
      ts.isArrayLiteralExpression(p) ||
      ts.isObjectLiteralExpression(p) ||
      ts.isShorthandPropertyAssignment(p) ||
      ts.isAsExpression(p)
    )
      c = p;
    else return false;
  }
}

/** `RACE_*` names that reach a builder (`SOURCE_BUILDERS`) or an interceptor helper (`TEST_HELPERS`), directly or through a
 * const or parameter alias. An import, export, `expect(RACE_X)`, `log(RACE_X)` or bare mention does not count. */
export function reachedTags(text: string, test: boolean): Set<string> {
  const out = new Set<string>();
  if (!/\bRACE_\w+/.test(text)) return out;
  const callees = test ? TEST_HELPERS : SOURCE_BUILDERS;
  const sf = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true);
  const ids: ts.Identifier[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
    if (ts.isIdentifier(n)) ids.push(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  const queue: { id: ts.Identifier; tag: string }[] = ids
    .filter((i) => i.text.startsWith('RACE_'))
    .map((id) => ({ id, tag: id.text }));
  const seen = new Set<string>();
  while (queue.length > 0) {
    const { id, tag } = queue.shift() as { id: ts.Identifier; tag: string };
    const found: string[] = [];
    if (reaches(id, callees, (a) => found.push(a), !test)) out.add(tag);
    for (const a of found) {
      if (seen.has(`${a}:${tag}`)) continue;
      seen.add(`${a}:${tag}`);
      for (const ref of ids) {
        if (ref.text === a && !(ts.isVariableDeclaration(ref.parent) && ref.parent.name === ref))
          queue.push({ id: ref, tag });
      }
    }
  }
  return out;
}

/** Tags with a duplicate value, no production use, or no test use. `files` maps path to text. */
export function tagProblems(files: Record<string, string>, tagFiles: string[]): string[] {
  const defs = Object.fromEntries(Object.entries(files).filter(([f]) => tagFiles.includes(f)));
  const tags = tagsOf(defs);
  const used = Object.entries(files).filter(([f]) => !tagFiles.includes(f));
  const cache = new Map<string, Set<string>>();
  const reached = (file: string, text: string) => {
    const hit = cache.get(file) ?? reachedTags(text, TEST_FILE.test(file));
    cache.set(file, hit);
    return hit;
  };
  const out: string[] = [];
  const seen = new Map<string, string>();
  for (const { name, value } of tags) {
    const other = seen.get(value);
    if (other) out.push(`${name} and ${other} share the value ${value}`);
    seen.set(value, name);
    const hits = used.filter(([f, text]) => reached(f, text).has(name));
    if (!hits.some(([f]) => !TEST_FILE.test(f))) out.push(`${name} has no production use`);
    if (!hits.some(([f]) => TEST_FILE.test(f))) out.push(`${name} has no test use`);
  }
  return out;
}

/** `file:line` of each SQL-text matcher in a scan test file that builds a race interceptor. */
export function sqlTextMatchers(rel: string, text: string): string[] {
  if (!MACHINERY.test(text)) return [];
  return text.split('\n').flatMap((line, i) => {
    if (line.includes('// sql-shape') || /^\s*(?:\/\/|\*)/.test(line)) return [];
    return MATCHERS.some((m) => m.test(line)) ? [`${rel}:${i + 1}: ${line.trim()}`] : [];
  });
}

function* allSources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* allSources(path);
    else if (name.endsWith('.ts')) yield path;
  }
}

if (import.meta.main) {
  const files = Object.fromEntries(
    [...allSources(join(root, WORKER))].map((p) => [relative(root, p), readFileSync(p, 'utf8')]),
  );
  const found = Object.entries(files)
    .filter(([f]) => TEST_FILE.test(f) && RACE_DIRS.some((d) => f.startsWith(d)))
    .flatMap(([f, text]) => sqlTextMatchers(f, text));
  const problems = tagProblems(files, TAG_FILES);
  if (problems.length > 0) {
    console.error(
      `Race tags must be unique and used by production code and a test:\n${problems.join('\n')}`,
    );
    process.exit(1);
  }
  if (found.length > 0) {
    console.error(
      `Race interceptors must match a tag from scan/race-tags.ts, not SQL text (mark a non-race inspection with // sql-shape):\n${found.join('\n')}`,
    );
    process.exit(1);
  }
}
