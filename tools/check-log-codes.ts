// Fails when a log.warn or log.error call in src/worker has neither a stable `code` nor an error,
// or when src/shared/alert-codes.ts and the code or docs/operations.md disagree.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { ALERT_CODES, type AlertRule } from '../src/shared/alert-codes.ts';
import { PIN_KEY, SENSITIVE_KEY } from '../src/worker/platform/log.ts';

const root = resolve(import.meta.dirname, '..');

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) yield path;
  }
}

const LOGGER = /(^|\.)(log|logger)$/;

export function findUncodedLogs(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const target = node.expression.expression.getText(sf).replace(/\?/g, '');
      if ((method === 'warn' || method === 'error') && LOGGER.test(target)) {
        const data = node.arguments[1];
        const ok =
          data === undefined
            ? false
            : !ts.isObjectLiteralExpression(data) ||
              data.properties.some(
                (p) =>
                  (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
                  ['code', 'error'].includes(p.name.getText(sf)),
              );
        if (!ok) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          found.push(`${relative(root, file)}:${line + 1}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Fields that are never copied into a mail, even when they pass the redaction regexes. */
const BARRED_FIELDS = new Set(['ipPrefix', 'subject', 'target', 'tokenId', 'identityId', 'email']);

/** Logged by the main Worker only from the test route that follows; remove when that route lands. */
const NOT_YET_LOGGED = new Set(['ALERT_TEST']);

const LEVELS = new Set(['debug', 'info', 'warn', 'error']);

/** Every `code: '<literal>'` in a logger call, with the call's level. */
export function loggedCodes(file: string, text: string): { code: string; level: string }[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: { code: string; level: string }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const level = node.expression.name.text;
      const target = node.expression.expression.getText(sf).replace(/\?/g, '');
      const data = node.arguments[1];
      if (LEVELS.has(level) && LOGGER.test(target) && data && ts.isObjectLiteralExpression(data))
        for (const p of data.properties)
          if (
            ts.isPropertyAssignment(p) &&
            p.name.getText(sf) === 'code' &&
            ts.isStringLiteralLike(p.initializer)
          )
            found.push({ code: p.initializer.text, level });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Codes an auxiliary Worker emits through its `alert('warn'|'error', '<code>'` channel. */
export function aliasedAlerts(text: string): { code: string; level: string }[] {
  return [...text.matchAll(/\balert\(\s*'(warn|error)'\s*,\s*'([^']+)'/g)].map((m) => ({
    level: m[1] as string,
    code: m[2] as string,
  }));
}

/** Backticked codes in sentences that say "alert on", and the codes in the Alerts table. */
export function docCodes(doc: string): { alertOn: string[]; table: string[] } {
  const alertOn: string[] = [];
  for (const line of doc.split('\n'))
    if (/alert on/i.test(line))
      for (const m of line.matchAll(/`([A-Za-z_][A-Za-z0-9_.]*)`/g)) alertOn.push(m[1] as string);
  const at = doc.search(/^#{2,3} Alerts\s*$/m);
  const table: string[] = [];
  if (at >= 0)
    for (const line of doc.slice(at).split('\n').slice(1)) {
      if (/^#{1,3} /.test(line)) break;
      const m = line.match(/^\|\s*`([^`]+)`/);
      if (m) table.push(m[1] as string);
    }
  return { alertOn, table };
}

export interface AlertInputs {
  rules: readonly AlertRule[];
  /** Codes found in src/worker logger calls. */
  wallet: { code: string; level: string }[];
  /** Codes found per auxiliary Worker's alert() calls. */
  aux: Record<string, { code: string; level: string }[]>;
  doc: string;
}

export function alertProblems({ rules, wallet, aux, doc }: AlertInputs): string[] {
  const out: string[] = [];
  for (const r of rules) {
    if (r.worker === 'wallet') {
      if (NOT_YET_LOGGED.has(r.code)) continue;
      const hits = wallet.filter((c) => c.code === r.code);
      if (hits.length === 0) out.push(`${r.code}: no log call in src/worker has this code.`);
      else if (!hits.some((c) => c.level === 'warn' || c.level === 'error'))
        out.push(`${r.code}: only logged at ${hits[0]?.level}; alerts need warn or error.`);
    } else if (r.worker !== '*') {
      if (!aux[r.worker]?.some((c) => c.code === r.code))
        out.push(`${r.code}: no alert() call in workers/${r.worker}/src has this code.`);
    }
    for (const f of r.fields ?? [])
      if (SENSITIVE_KEY.test(f) || PIN_KEY.test(f) || BARRED_FIELDS.has(f))
        out.push(`${r.code}: field "${f}" must not be copied into a mail.`);
  }
  const known = new Set(rules.map((r) => r.code));
  const { alertOn, table } = docCodes(doc);
  for (const c of alertOn)
    if (!known.has(c))
      out.push(`docs/operations.md says "alert on" ${c}, which is not in ALERT_CODES.`);
  for (const c of known)
    if (!table.includes(c)) out.push(`${c}: missing from the Alerts table in docs/operations.md.`);
  for (const c of table)
    if (!known.has(c)) out.push(`docs/operations.md Alerts table lists ${c}, not in ALERT_CODES.`);
  return out;
}

if (import.meta.main) {
  const bad = [...sources(join(root, 'src/worker'))].flatMap((f) =>
    findUncodedLogs(f, readFileSync(f, 'utf8')),
  );
  if (bad.length > 0) {
    process.stderr.write(`log.warn/log.error without code or error:\n${bad.join('\n')}\n`);
    process.exit(1);
  }
  const wallet = [...sources(join(root, 'src/worker'))].flatMap((f) =>
    loggedCodes(f, readFileSync(f, 'utf8')),
  );
  const aux: AlertInputs['aux'] = {};
  for (const w of readdirSync(join(root, 'workers')))
    aux[w] = [...sources(join(root, 'workers', w, 'src'))].flatMap((f) =>
      aliasedAlerts(readFileSync(f, 'utf8')),
    );
  const problems = alertProblems({
    rules: ALERT_CODES,
    wallet,
    aux,
    doc: readFileSync(join(root, 'docs/operations.md'), 'utf8'),
  });
  if (problems.length > 0) {
    process.stderr.write(`alert codes out of step:\n${problems.join('\n')}\n`);
    process.exit(1);
  }
}
