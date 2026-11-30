/**
 * Finds data-destroying statements in a migration (finding D15-06). A lint, not a proof: a filter that
 * is not a literal tautology counts as a filter, even if it matches every row (`WHERE id IN (SELECT id FROM orgs)`);
 * review owns that residue. `x IS NOT NULL` on a NOT NULL key is also out of reach and is treated as a filter.
 * Comments and string literals are ignored; quoted identifiers are opaque names, never keywords.
 */
export type DestructiveKind =
  | 'drop-table'
  | 'drop-column'
  | 'rename-table'
  | 'rename-column'
  | 'delete-no-where'
  | 'update-no-where'
  | 'replace'
  | 'upsert-select'
  | 'table-rebuild'
  | 'unparsed';

export interface Destructive {
  kind: DestructiveKind;
  /** Lowercase, unquoted target table ('' when there is none). */
  table: string;
  /** Lowercase column for drop-column and rename-column. */
  column?: string;
  statement: string;
}

interface Token {
  /** Text for display. */
  v: string;
  /** Uppercase for a bare word, 'ID' for a quoted identifier, the character for punctuation. */
  up: string;
  /** Lowercase name for a word or quoted identifier. */
  name: string;
}

const CLOSERS: Record<string, string> = { '"': '"', '`': '`', '[': ']' };

function tokenize(sql: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < sql.length) {
    const c = sql[i] as string;
    const two = sql.slice(i, i + 2);
    if (/\s/.test(c)) i++;
    else if (two === '--') {
      while (i < sql.length && sql[i] !== '\n') i++;
    } else if (two === '/*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'") {
      i++;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") i += 2;
        else if (sql[i] === "'") break;
        else i++;
      }
      i++;
      out.push({ v: "''", up: 'STR', name: '' });
    } else if (c in CLOSERS) {
      const close = CLOSERS[c] as string;
      let name = '';
      i++;
      while (i < sql.length) {
        if (sql[i] === close && close !== ']' && sql[i + 1] === close) {
          name += close;
          i += 2;
        } else if (sql[i] === close) break;
        else name += sql[i++];
      }
      i++;
      out.push({ v: `${c}${name}${close}`, up: 'ID', name: name.toLowerCase() });
    } else if (/[A-Za-z0-9_$]/.test(c)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_$]/.test(sql[j] as string)) j++;
      const word = sql.slice(i, j);
      out.push({ v: word, up: word.toUpperCase(), name: word.toLowerCase() });
      i = j;
    } else {
      out.push({ v: c, up: c, name: '' });
      i++;
    }
  }
  return out;
}

const isName = (t: Token | undefined) => t !== undefined && (t.up === 'ID' || /^[A-Z_]/.test(t.up));

/** Splits on `;`, except a CREATE TRIGGER, which ends at its own END. Returns null for the statement left open. */
function split(tokens: Token[]): { statements: Token[][]; open: Token[] | null } {
  const statements: Token[][] = [];
  let cur: Token[] = [];
  let trigger = false;
  let caseDepth = 0;
  for (const t of tokens) {
    if (t.up === ';' && (!trigger || (cur[cur.length - 1]?.up === 'END' && caseDepth === 0))) {
      if (cur.length > 0) statements.push(cur);
      cur = [];
      trigger = false;
      continue;
    }
    if (trigger && t.up === 'CASE') caseDepth++;
    else if (trigger && t.up === 'END' && caseDepth > 0) caseDepth--;
    cur.push(t);
    if (
      !trigger &&
      t.up === 'TRIGGER' &&
      /^CREATE( TEMP| TEMPORARY)? TRIGGER$/.test(cur.map((x) => x.up).join(' '))
    )
      trigger = true;
  }
  if (trigger) return { statements, open: cur };
  if (cur.length > 0) statements.push(cur);
  return { statements, open: null };
}

/** Index of the first top-level token (outside parentheses) that is one of `words`, from `from`. */
function topLevel(t: Token[], words: string[], from = 0): number {
  let depth = 0;
  for (let i = from; i < t.length; i++) {
    const up = (t[i] as Token).up;
    if (up === '(') depth++;
    else if (up === ')') depth--;
    else if (depth === 0 && words.includes(up)) return i;
  }
  return -1;
}

function alwaysTrue(disjunct: Token[]): boolean {
  const text = disjunct
    .map((t) => t.up)
    .filter((u) => u !== '(' && u !== ')')
    .join(' ');
  return /^(TRUE|\d*[1-9]\d*|NOT (0|FALSE)|(\d+) = \3)$/.test(text);
}

/** True when the statement has a WHERE that is not a literal tautology (`1`, `true`, `1=1`, or `... OR 1`). */
function filtered(t: Token[], from: number): boolean {
  const w = topLevel(t, ['WHERE'], from);
  if (w < 0) return false;
  const end = topLevel(t, ['RETURNING', 'ORDER', 'LIMIT'], w);
  const pred = t.slice(w + 1, end < 0 ? t.length : end);
  let start = 0;
  for (;;) {
    const or = topLevel(pred, ['OR'], start);
    if (alwaysTrue(pred.slice(start, or < 0 ? pred.length : or))) return false;
    if (or < 0) return true;
    start = or + 1;
  }
}

/** Table name after a keyword chain: `name`, `schema.name`. */
function tableAt(t: Token[], i: number): string {
  const first = t[i];
  if (isName(first) && t[i + 1]?.up === '.' && isName(t[i + 2])) return (t[i + 2] as Token).name;
  return isName(first) ? (first as Token).name : '';
}

/** Table identity: `main.x` is `x`; `temp.x` stays distinct. */
function tableKey(t: Token[], i: number): string {
  const schema = t[i + 1]?.up === '.' && isName(t[i]) ? (t[i] as Token).name : 'main';
  const name = tableAt(t, i);
  return schema === 'main' ? name : `${schema}.${name}`;
}

const afterTable = (t: Token[], i: number) => (t[i + 1]?.up === '.' ? i + 3 : i + 1);

/** Skips a leading WITH ... clause so the statement verb is first. */
function mainStatement(t: Token[]): Token[] {
  if (t[0]?.up !== 'WITH') return t;
  const i = topLevel(t, ['DELETE', 'UPDATE', 'INSERT', 'REPLACE', 'SELECT'], 1);
  return i < 0 ? t : t.slice(i);
}

const show = (t: Token[]) => t.map((x) => x.v).join(' ');

function dml(t: Token[]): Destructive[] {
  const s = mainStatement(t);
  const up = s.map((x) => x.up);
  const statement = show(t);
  if (up[0] === 'DELETE' && up[1] === 'FROM')
    return filtered(s, 2) ? [] : [{ kind: 'delete-no-where', table: tableAt(s, 2), statement }];
  if (up[0] === 'UPDATE') {
    const orReplace = up[1] === 'OR' && up[2] === 'REPLACE';
    const at = up[1] === 'OR' ? 3 : 1;
    const table = tableAt(s, at);
    if (orReplace) return [{ kind: 'replace', table, statement }];
    return filtered(s, at) ? [] : [{ kind: 'update-no-where', table, statement }];
  }
  const replaceAt =
    up[0] === 'REPLACE' ? 1 : up[0] === 'INSERT' && up[1] === 'OR' && up[2] === 'REPLACE' ? 3 : -1;
  if (replaceAt >= 0) return [{ kind: 'replace', table: tableAt(s, replaceAt + 1), statement }];
  if (up[0] === 'INSERT') {
    let on = topLevel(s, ['ON']);
    while (on >= 0 && up[on + 1] !== 'CONFLICT') on = topLevel(s, ['ON'], on + 1);
    const doUpdate =
      on < 0 ? -1 : s.findIndex((x, i) => i > on && x.up === 'DO' && up[i + 1] === 'UPDATE');
    const select = topLevel(s, ['SELECT']);
    // An upsert is bounded by a real WHERE on its source SELECT (the trigger pattern) or on its DO UPDATE.
    if (
      doUpdate >= 0 &&
      select >= 0 &&
      select < on &&
      !filtered(s.slice(0, on), select) &&
      !filtered(s, doUpdate)
    )
      return [{ kind: 'upsert-select', table: tableAt(s, up.indexOf('INTO') + 1), statement }];
  }
  return [];
}

function alter(t: Token[]): Destructive[] {
  const up = t.map((x) => x.up);
  const table = tableAt(t, 2);
  const i = afterTable(t, 2);
  const statement = show(t);
  if (up[i] === 'RENAME') {
    if (up[i + 1] === 'TO')
      return [{ kind: 'rename-table', table: (t[i + 2] as Token).name, statement }];
    const col = up[i + 1] === 'COLUMN' ? i + 2 : i + 1;
    return [{ kind: 'rename-column', table, column: t[col]?.name ?? '', statement }];
  }
  if (up[i] === 'DROP') {
    const col = up[i + 1] === 'COLUMN' ? i + 2 : i + 1;
    return [{ kind: 'drop-column', table, column: t[col]?.name ?? '', statement }];
  }
  return [];
}

export function findDestructive(sql: string): Destructive[] {
  const { statements, open } = split(tokenize(sql));
  const found: Destructive[] = [];
  const renamedTo = new Set<string>();
  for (const s of statements)
    if (s[0]?.up === 'ALTER' && s[1]?.up === 'TABLE')
      for (const d of alter(s)) if (d.kind === 'rename-table') renamedTo.add(d.table);
  const created = new Set<string>();
  const dropped = new Set<string>();
  for (const s of statements) {
    const up = s.map((x) => x.up);
    if (up[0] === 'CREATE') {
      // Only a plain CREATE TABLE proves the name is new: IF NOT EXISTS is a no-op on an existing table, and TEMP is another schema.
      if (up[1] === 'TABLE' && up[2] !== 'IF') created.add(tableKey(s, 2));
      if (up.includes('TRIGGER')) {
        const begin = up.indexOf('BEGIN');
        const body = begin < 0 ? [] : s.slice(begin + 1, s.length - 1);
        let cur: Token[] = [];
        for (const t of [...body, { v: ';', up: ';', name: '' }]) {
          if (t.up === ';') {
            if (cur.length > 0) found.push(...dml(cur));
            cur = [];
          } else cur.push(t);
        }
      }
    } else if (up[0] === 'DROP' && up[1] === 'TABLE') {
      const at = up[2] === 'IF' ? 4 : 2;
      const table = tableAt(s, at);
      const key = tableKey(s, at);
      if (created.has(key)) continue;
      if (key === table && (created.has(`_keep_${table}`) || renamedTo.has(table))) {
        if (!dropped.has(table)) found.push({ kind: 'table-rebuild', table, statement: show(s) });
        dropped.add(table);
      } else found.push({ kind: 'drop-table', table, statement: show(s) });
    } else if (up[0] === 'ALTER' && up[1] === 'TABLE') {
      for (const d of alter(s)) {
        // A rename onto a dropped table is the tail of a rebuild; a rename of a table this file made is harmless.
        if (d.kind === 'rename-table' && (dropped.has(d.table) || created.has(tableKey(s, 2))))
          continue;
        found.push(d);
      }
    } else found.push(...dml(s));
  }
  if (open) found.push({ kind: 'unparsed', table: '', statement: show(open) });
  return found;
}
