// Finds where a `RACE_*` tag reaches a SQL builder (production) or a race interceptor (tests). An import, export,
// `expect(RACE_X)`, `log(RACE_X)` or `cache.first(RACE_X)` is not a use. Aliases are followed inside one file only.
import ts from 'typescript';

/** SQL builders in production code that take a tag or a statement text (`${RACE_X}` in a template argument, or the tag itself).
 * A builder counts only when the file imports or defines the name, or calls it on a D1 receiver (`db`, `ctx.db`, `env.DB`, a
 * `D1Database` parameter). Where: `platform/db.ts` (`stmt`, `exactStmt`, `prepare`, `all`, `first`, `update`, `upsert`,
 * `insertJoined`, `insertSelect`), `platform/authority-include.ts` (`writePart`),
 * `modules/scan/{repo-read-authority,scan-predicate,repo-staff,repo-lookup-backfill}.ts` (`scanRead`, `withCtes`,
 * `staffStatement`, `upsertSetting`), `modules/settings/repo.ts` (`readSystemValue`), `modules/audit/repo.ts` (`auditStmt`),
 * `modules/templates/repo-release-write.ts` (`returningId`). */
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

/** Race interceptor helpers in tests; the file must import or define the name. Where: `modules/scan/batch-interceptor-test-support.ts`
 * (`beforeBatch`, `afterBatch`, `beforeStatement`), `modules/scan/{act-authority,action-template-read-race,repo-undo-authority}-test-fixtures.ts`
 * (`raceGate`, `raceRaw`, `raceBatch`), `modules/templates/testing.ts` (`watchBatch`), `modules/scan/branding.test.ts` (`beforeRead`),
 * `modules/templates/release-grants.test.ts` (`raceBefore`), `racing`, `hook` and `scanWhile` (`act-stale-refusal.test.ts`) in the race tests. */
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
  'hook',
  'scanWhile',
  'beforeRun',
]);

/** `sql.includes(RACE_X)` matches a tag when its receiver is a parameter of an enclosing function, or it sits inside an
 * interceptor: a callback of a `TEST_HELPERS` call, a `Proxy`, one of these wrappers, or a function assigned to `prepare`/`batch`.
 * `[RACE_X].includes(RACE_X)` and `list.includes(RACE_X)` on a plain value do not count. */
const INTERCEPTORS: ReadonlySet<string> = new Set([
  'interceptBatches',
  'raceFence',
  'afterCandidateRead',
]);
const INTERCEPT_PROPS: ReadonlySet<string> = new Set(['prepare', 'batch', 'get']);

/** Object properties that carry SQL text or a tag into a builder (`{ tag: RACE_X }`, `{ sql }`). */
const SQL_PROPS: ReadonlySet<string> = new Set(['tag', 'sql', 'ctes']);
const ITERATORS: ReadonlySet<string> = new Set([
  'map',
  'forEach',
  'flatMap',
  'some',
  'every',
  'filter',
]);
const D1_RECEIVER = /(?:^|\.)(?:db|DB)$/;

type Scope = { declared: Set<string>; d1: Set<string>; test: boolean };

const isFn = (n: ts.Node): n is ts.FunctionLikeDeclaration =>
  ts.isArrowFunction(n) ||
  ts.isFunctionExpression(n) ||
  ts.isFunctionDeclaration(n) ||
  ts.isMethodDeclaration(n);

function scopeOf(sf: ts.SourceFile, test: boolean): Scope {
  const declared = new Set<string>();
  const d1 = new Set<string>();
  const visit = (n: ts.Node): void => {
    if (ts.isImportClause(n) && n.name) declared.add(n.name.text);
    if (ts.isImportSpecifier(n) || ts.isNamespaceImport(n)) declared.add(n.name.text);
    if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) && n.name)
      declared.add(n.name.text);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) declared.add(n.name.text);
    if (
      ts.isParameter(n) &&
      ts.isIdentifier(n.name) &&
      /\bD1Database/.test(n.type?.getText() ?? '')
    )
      d1.add(n.name.text);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { declared, d1, test };
}

const calleeName = (e: ts.Expression): string =>
  ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '';

/** A function or a wrapper in an ancestor chain that intercepts statements. */
function insideInterceptor(n: ts.Node): boolean {
  for (let c = n.parent; c; c = c.parent) {
    if (ts.isNewExpression(c) && calleeName(c.expression) === 'Proxy') return true;
    if (ts.isCallExpression(c)) {
      const name = calleeName(c.expression);
      if (TEST_HELPERS.has(name) || INTERCEPTORS.has(name)) return true;
    }
    if (isFn(c)) {
      const p = c.parent;
      if (ts.isPropertyAssignment(p) && INTERCEPT_PROPS.has(p.name.getText())) return true;
      if (ts.isMethodDeclaration(c) && INTERCEPT_PROPS.has(c.name.getText())) return true;
      if (ts.isBinaryExpression(p) && INTERCEPT_PROPS.has(calleeName(p.left as ts.Expression)))
        return true;
    }
  }
  return false;
}

/** The receiver is a statement-text parameter or destructured binding of an enclosing function (`(sql) => sql.includes(RACE_X)`). */
function isParamOfEnclosingFn(recv: ts.Expression, from: ts.Node): boolean {
  if (!ts.isIdentifier(recv)) return false;
  for (let c = from.parent; c; c = c.parent) {
    if (!isFn(c)) continue;
    const names: string[] = [];
    const collect = (b: ts.Node): void => {
      if (ts.isIdentifier(b)) names.push(b.text);
      else if (ts.isBindingElement(b)) collect(b.name);
      else if (ts.isObjectBindingPattern(b) || ts.isArrayBindingPattern(b))
        b.elements.forEach(collect);
    };
    for (const prm of c.parameters) collect(prm.name);
    if (names.includes(recv.text)) return true;
  }
  return false;
}

function isCallee(call: ts.CallExpression | ts.NewExpression, scope: Scope): boolean {
  const e = call.expression;
  const name = calleeName(e);
  if (scope.test) {
    if (ts.isPropertyAccessExpression(e)) {
      return (
        name === 'includes' && (isParamOfEnclosingFn(e.expression, call) || insideInterceptor(call))
      );
    }
    return TEST_HELPERS.has(name) && scope.declared.has(name);
  }
  if (ts.isIdentifier(e)) return SOURCE_BUILDERS.has(name) && scope.declared.has(name);
  if (!ts.isPropertyAccessExpression(e) || !SOURCE_BUILDERS.has(name)) return false;
  const recv = e.expression.getText();
  return D1_RECEIVER.test(recv) || scope.d1.has(recv);
}

type Carrier = { node: ts.Node; tag: string };

/** Walks up from a carrier of a tag through templates, operands, arrays and objects to the call that receives it. An alias
 * (const, parameter, loop or iterator variable, or a function returning the tag) is reported through `alias`. */
function reaches(n: ts.Node, scope: Scope, alias: (name: string, fn: boolean) => void): boolean {
  const src = !scope.test;
  let c = n;
  for (;;) {
    const p = c.parent;
    if (!p) return false;
    if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
      return p.arguments?.includes(c as ts.Expression) === true && isCallee(p, scope);
    }
    if (ts.isArrayLiteralExpression(c) && ts.isForOfStatement(p) && p.expression === c) {
      const d = ts.isVariableDeclarationList(p.initializer)
        ? p.initializer.declarations[0]
        : undefined;
      if (d && ts.isIdentifier(d.name)) alias(d.name.text, false);
      return false;
    }
    if (
      ts.isArrayLiteralExpression(c) &&
      ts.isPropertyAccessExpression(p) &&
      p.expression === c &&
      ITERATORS.has(p.name.text)
    ) {
      const call = p.parent;
      const cb = ts.isCallExpression(call) ? call.arguments[0] : undefined;
      const first = cb && isFn(cb) ? cb.parameters[0] : undefined;
      if (first && ts.isIdentifier(first.name)) alias(first.name.text, false);
      return false;
    }
    if (src && ts.isShorthandPropertyAssignment(p) && SQL_PROPS.has(p.name.text)) return true;
    if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === c)) {
      if (!src) return false;
      const fn = ts.isReturnStatement(p) ? enclosingFn(p) : p;
      const name = fn && fnName(fn);
      if (name) alias(name, true);
      return false;
    }
    if (ts.isPropertyAccessExpression(p) && p.expression === c) c = p;
    else if (ts.isPropertyAssignment(p) && p.initializer === c) {
      if (src && SQL_PROPS.has(p.name.getText())) return true;
      c = p.parent;
    } else if (ts.isVariableDeclaration(p) || ts.isParameter(p)) {
      if (p.initializer === c && ts.isIdentifier(p.name)) alias(p.name.text, false);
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

function enclosingFn(n: ts.Node): ts.FunctionLikeDeclaration | undefined {
  for (let c = n.parent; c; c = c.parent) if (isFn(c)) return c;
  return undefined;
}

/** Name of a function declaration, or of the variable an arrow or function expression is assigned to. */
function fnName(fn: ts.FunctionLikeDeclaration): string | undefined {
  if (ts.isFunctionDeclaration(fn) && fn.name) return fn.name.text;
  const p = fn.parent;
  return ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) ? p.name.text : undefined;
}

/** `RACE_*` names that reach a builder (`SOURCE_BUILDERS`) or an interceptor (`TEST_HELPERS`) in this file, directly or through
 * an alias. An import, export, `expect(RACE_X)`, `log(RACE_X)` or bare mention does not count. */
export function reachedTags(text: string, test: boolean): Set<string> {
  const out = new Set<string>();
  if (!/\bRACE_\w+/.test(text)) return out;
  const sf = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true);
  const scope = scopeOf(sf, test);
  const ids: ts.Identifier[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
    if (ts.isIdentifier(n)) ids.push(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  const queue: Carrier[] = ids
    .filter((i) => i.text.startsWith('RACE_'))
    .map((node) => ({ node, tag: node.text }));
  const seen = new Set<string>();
  while (queue.length > 0) {
    const { node, tag } = queue.shift() as Carrier;
    const found: { name: string; fn: boolean }[] = [];
    if (reaches(node, scope, (name, fn) => found.push({ name, fn }))) out.add(tag);
    for (const { name, fn } of found) {
      if (seen.has(`${name}:${tag}`)) continue;
      seen.add(`${name}:${tag}`);
      for (const ref of ids) {
        if (ref.text !== name || (ts.isVariableDeclaration(ref.parent) && ref.parent.name === ref))
          continue;
        if (!fn) queue.push({ node: ref, tag });
        else if (ts.isCallExpression(ref.parent) && ref.parent.expression === ref)
          queue.push({ node: ref.parent, tag });
      }
    }
  }
  return out;
}
