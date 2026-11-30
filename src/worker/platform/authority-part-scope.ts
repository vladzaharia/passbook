// The reference model of a part: every table it names (FROM, JOIN, the UPDATE target) with its alias and
// the SELECT core that defines it, so a tenant term counts only for the reference it names, held as a
// conjunct at that reference's own level.
import { AuthorityError } from './authority-error.ts';
import { closeOf, depthZero, isConjunct, openOf } from './authority-sqltext.ts';

const override = (message: string) => new AuthorityError('GRANT_SCOPE_OVERRIDE', message);

export interface Def {
  readonly table: string;
  readonly alias: string;
  readonly at: number;
  /** The `(` of its subquery, -1 at the top: its terms hold as conjuncts up to there. */
  readonly level: number;
  /** Its SELECT core: the subquery's `(`, or the compound or upsert keyword that starts the core. */
  readonly core: number;
  /** Inside an EXISTS or IN body: it only narrows the rows a write touches. */
  readonly filter: boolean;
}

export interface PartScope {
  readonly text: string;
  readonly defs: readonly Def[];
  readonly ctes: ReadonlySet<string>;
  /** The UPDATE or DELETE target. */
  readonly target?: Def;
}

const KEYWORD =
  /^(?:where|join|left|right|full|inner|outer|cross|natural|on|using|group|order|limit|union|intersect|except|set|returning|window|having|values|select|indexed|not)$/i;
// SQLite resolves the names of an upsert clause against the target and `excluded` only.
const SPLIT = /\b(?:UNION(?:\s+ALL)?|INTERSECT|EXCEPT)\b|\bON\s+CONFLICT\b/gi;
const REF = /\b(?:FROM|JOIN)\s+([a-z_]\w*)(\s*[.(])?(?:\s+(?:AS\s+)?([a-z_]\w*))?/gi;
const UPDATE_HEAD =
  /(?<!\bDO\s+)\bUPDATE(?:\s+OR\s+\w+)?\s+([a-z_]\w*)(?:\s+(?:AS\s+)?([a-z_]\w*))?/i;
const CTE =
  /(?:\bWITH(?:\s+RECURSIVE)?|,)\s*([a-z_]\w*)\s*(?:\([^()]*\))?\s*AS\s*(?:NOT\s+)?(?:MATERIALIZED\s+)?\(/gi;

const isSubquery = (text: string, open: number) =>
  /^\s*(?:SELECT|WITH)\b/i.test(text.slice(open + 1));

function levelOf(text: string, at: number): number {
  for (let open = openOf(text, at); open >= 0; open = openOf(text, open))
    if (isSubquery(text, open)) return open;
  return -1;
}

function coreOf(text: string, at: number): number {
  const level = levelOf(text, at);
  const end = level < 0 ? text.length : closeOf(text, level);
  const flat = depthZero(text.slice(level + 1, end)).slice(0, at - level - 1);
  let core = level;
  for (const m of flat.matchAll(SPLIT)) core = level + 1 + (m.index ?? 0);
  return core;
}

/** The cores whose names are visible at `at`, innermost first. */
function coresAt(text: string, at: number): number[] {
  const out: number[] = [];
  for (let pos = at; ; ) {
    out.push(coreOf(text, pos));
    pos = levelOf(text, pos);
    if (pos < 0) return out;
  }
}

function inFilter(text: string, at: number): boolean {
  for (let open = levelOf(text, at); open >= 0; open = levelOf(text, open))
    if (/\b(?:EXISTS|IN)\s*$/i.test(text.slice(0, open))) return true;
  return false;
}

/** Parses the references of literal-stripped part text; a schema-qualified table or a reused alias is refused. */
export function scopeOf(text: string): PartScope {
  const defs: Def[] = [];
  const add = (table: string, alias: string | undefined, at: number) => {
    const level = levelOf(text, at);
    const name = alias && !KEYWORD.test(alias) ? alias.toLowerCase() : table.toLowerCase();
    const def = {
      table: table.toLowerCase(),
      alias: name,
      at,
      level,
      core: coreOf(text, at),
      filter: inFilter(text, at),
    };
    if (defs.some((d) => d.alias === def.alias && d.core === def.core))
      throw override(`A part reuses the alias ${name} in one SELECT.`);
    defs.push(def);
    return def;
  };
  let target: Def | undefined;
  const head = UPDATE_HEAD.exec(text);
  if (head?.[1]) target = add(head[1], head[2], head.index);
  for (const m of text.matchAll(REF)) {
    const at = m.index ?? 0;
    if (/\bDISTINCT\s+$/i.test(text.slice(0, at))) continue;
    if (m[2]?.trim() === '.') throw override('A part cannot name a schema-qualified table.');
    if (m[2]?.trim() === '(') continue;
    const def = add(m[1] ?? '', m[3], at);
    if (/\bDELETE\s+$/i.test(text.slice(0, at))) target = def;
  }
  const ctes = new Set([...text.matchAll(CTE)].map((m) => (m[1] ?? '').toLowerCase()));
  return { text, defs, ctes, ...(target ? { target } : {}) };
}

/** The reference `alias` names at `at`: the innermost visible one. */
export function resolve(s: PartScope, alias: string, at: number): Def | undefined {
  const name = alias.toLowerCase();
  for (const core of coresAt(s.text, at)) {
    const d = s.defs.find((x) => x.alias === name && x.core === core);
    if (d) return d;
  }
  return undefined;
}

/**
 * Whether a column written `q.col` (or bare) at `at` is `d`'s. A bare column counts only in `d`'s own core,
 * where SQLite binds it to `d` or fails as ambiguous.
 */
export const refersTo = (s: PartScope, d: Def, qualifier: string | undefined, at: number) =>
  qualifier ? resolve(s, qualifier, at) === d : coreOf(s.text, at) === d.core;

const col = (column: string) => `(?:\\b([a-z_]\\w*)\\.|(?<![\\w.]))${column}`;
const conjunct = (s: PartScope, d: Def, at: number, end: number) =>
  isConjunct(s.text, at, end, { level: d.level, joined: d.at });

/**
 * `d.column = {marker}` (either side) as a conjunct at `d`'s level. `strict` refuses the platform-or-own form
 * (`d.org_id IS NULL OR d.org_id = {org}`), which a write may not lean on.
 */
export function markerTied(
  s: PartScope,
  d: Def,
  column: string,
  marker: string,
  strict = false,
): boolean {
  const forms = [
    new RegExp(`${col(column)}\\s*=\\s*\\{${marker}\\}`, 'gi'),
    new RegExp(`\\{${marker}\\}\\s*=\\s*${col(column)}\\b`, 'gi'),
  ];
  for (const re of forms)
    for (const m of s.text.matchAll(re)) {
      const at = m.index ?? 0;
      const end = at + m[0].length;
      if (!refersTo(s, d, m[1], at)) continue;
      if (
        strict &&
        (/\bIS\s+NULL\s+OR\s*$/i.test(s.text.slice(0, at)) || /^\s*OR\b/i.test(s.text.slice(end)))
      )
        continue;
      if (conjunct(s, d, at, end)) return true;
    }
  return false;
}

/** A reference `b.c` that `d.column` equals as a conjunct at `d`'s level: `d.column = b.c`, `b.c = d.column`. */
export function equalities(s: PartScope, d: Def, column: string): { b: Def; c: string }[] {
  const other = '(?<![\\w.])([a-z_]\\w*)\\.([a-z_]\\w*)(?![\\w.(])';
  const out: { b: Def; c: string }[] = [];
  const forms: [RegExp, number, number, number][] = [
    [new RegExp(`${col(column)}\\s*=\\s*${other}`, 'gi'), 1, 2, 3],
    [new RegExp(`${other}\\s*=\\s*${col(column)}\\b`, 'gi'), 3, 1, 2],
  ];
  for (const [re, q, b, c] of forms)
    for (const m of s.text.matchAll(re)) {
      const at = m.index ?? 0;
      const ref = resolve(s, m[b] ?? '', at);
      if (!ref || ref === d || !refersTo(s, d, m[q], at)) continue;
      if (conjunct(s, d, at, at + m[0].length)) out.push({ b: ref, c: (m[c] ?? '').toLowerCase() });
    }
  return out;
}

// A compound body (`... UNION SELECT ?`) yields rows its first SELECT does not tie.
const compound = (s: PartScope, open: number) =>
  /\b(?:UNION|INTERSECT|EXCEPT)\b/i.test(depthZero(s.text.slice(open + 1, closeOf(s.text, open))));

/** `d.column IN (SELECT b.c FROM ...)` as a conjunct at `d`'s level, with `b` the first table of that SELECT. */
export function memberships(s: PartScope, d: Def, column: string): { b: Def; c: string }[] {
  const re = new RegExp(
    `${col(column)}\\s+IN\\s*\\(\\s*SELECT\\s+(?:([a-z_]\\w*)\\.)?([a-z_]\\w*)\\s+FROM\\b`,
    'gi',
  );
  const out: { b: Def; c: string }[] = [];
  for (const m of s.text.matchAll(re)) {
    const at = m.index ?? 0;
    const open = at + m[0].indexOf('(');
    const b = s.defs.find((x) => x.level === open);
    if (!b || compound(s, open) || (m[2] && m[2].toLowerCase() !== b.alias)) continue;
    if (!refersTo(s, d, m[1], at)) continue;
    if (conjunct(s, d, at, closeOf(s.text, open) + 1))
      out.push({ b, c: (m[3] ?? '').toLowerCase() });
  }
  return out;
}

/** The reference a top-level insert value `alias.column` reads, with the column. */
export function topValue(s: PartScope, value: string): { b: Def; c: string } | undefined {
  const m = /^([a-z_]\w*)\.([a-z_]\w*)$/i.exec(value.trim());
  const b = m && s.defs.find((x) => x.core === -1 && x.alias === (m[1] ?? '').toLowerCase());
  return b && m ? { b, c: (m[2] ?? '').toLowerCase() } : undefined;
}
