// Tie lints of an include write part: the tenant, mode, pass and parent columns of the row it writes.

import { AuthorityError } from './authority-error.ts';
import { edgeHeld, insertEdgeHeld, PASS_EDGE, type TieContext } from './authority-part-class.ts';
import { markerTied, type PartScope } from './authority-part-scope.ts';
import { PART_EDGES } from './authority-part-tables.ts';
import { depthZero, hasConjunct, splitTopLevel, type WriteKind } from './authority-sqltext.ts';
import {
  type Edge,
  HOLDER_PART_PINS,
  MODE_BEARING_TABLES,
  ORG_BEARING_TABLES,
  PASS_BEARING_TABLES,
} from './authority-tables.ts';

const override = (message: string) => new AuthorityError('GRANT_SCOPE_OVERRIDE', message);

/** `alias.column = {marker}` (either side), held as a conjunct of the part or of the alias's own `level`. */
export const tied = (text: string, alias: string, column: string, marker: string, level = -1) =>
  hasConjunct(
    text,
    new RegExp(
      `\\b${alias}\\.${column}\\s*=\\s*\\{${marker}\\}|\\{${marker}\\}\\s*=\\s*${alias}\\.${column}\\b`,
      'gi',
    ),
    { level },
  );

export type InsertRows = { columns: string[]; rows: string[][] } | null;

export function insertExpressions(text: string): InsertRows {
  const head =
    /\b(?:INSERT(?:\s+OR\s+\w+)?|REPLACE)\s+INTO\s+\w+\s*\(([^)]*)\)\s*(SELECT|VALUES)\b/i.exec(
      text,
    );
  if (!head) return null;
  const columns = (head[1] ?? '').split(',').map((c) => c.trim().toLowerCase());
  const tail = text.slice(head.index + head[0].length);
  if ((head[2] ?? '').toUpperCase() === 'SELECT') {
    const end = /\b(?:FROM|WHERE|ON\s+CONFLICT|RETURNING)\b/i.exec(tail)?.index ?? tail.length;
    return { columns, rows: [splitTopLevel(tail.slice(0, end))] };
  }
  const rows: string[][] = [];
  let depth = 0;
  let from = -1;
  for (let i = 0; i < tail.length; i++) {
    if (tail[i] === '(') {
      if (depth++ === 0) from = i + 1;
    } else if (tail[i] === ')' && --depth === 0) rows.push(splitTopLevel(tail.slice(from, i)));
    else if (depth === 0 && /\bON\s+CONFLICT\b/i.test(tail.slice(i, i + 12))) break;
  }
  return { columns, rows };
}

/**
 * The column rule of one write: `{marker}` at the column of an insert, or the target's own
 * `column = {marker}` as a conjunct of the statement. A term inside a subquery ties that subquery's table,
 * not the target, and the platform-or-own form does not count.
 */
function lintColumn(
  kind: WriteKind,
  table: string,
  s: PartScope,
  column: string,
  marker: string,
  ins: InsertRows,
) {
  const need = `${table} must tie ${column} to {${marker}}.`;
  if (kind === 'insert') {
    const at = ins?.columns.indexOf(column) ?? -1;
    if (!ins || at < 0 || ins.rows.length === 0) throw override(need);
    for (const row of ins.rows) if ((row[at] ?? '').trim() !== `{${marker}}`) throw override(need);
    return;
  }
  if (!s.target || !markerTied(s, s.target, column, marker, true)) throw override(need);
}

/** A row pinned through its transfer: the transfer row of `{pass}` is the one the write names. */
function lintTransferPin(
  kind: WriteKind,
  table: string,
  text: string,
  column: string,
  ins: InsertRows,
) {
  const need = `${table} must be tied to a transfer of {pass}.`;
  const m = /\bFROM\s+pass_credential_transfers\s+(?:AS\s+)?([a-z_]\w*)\s+WHERE\b/i.exec(text);
  const alias = m?.[1];
  if (!alias || !tied(text, alias, 'pass_id', 'pass')) throw override(need);
  if (kind === 'insert') {
    const at = ins?.columns.indexOf(column) ?? -1;
    if (!ins || at < 0 || ins.rows.some((r) => (r[at] ?? '').trim() !== `${alias}.id`))
      throw override(need);
    return;
  }
  if (!hasConjunct(text, new RegExp(`\\b${alias}\\.id\\s*=\\s*(?:${table}\\.)?${column}\\b`, 'g')))
    throw override(need);
}

/**
 * A row with a parent edge (a pass-bearing row under a tenant grant, an org-less child) names a parent row of
 * the grant's tenant: `col = b.key` or `col IN (SELECT b.key FROM parent b ...)` with `b` tied, or (insert)
 * `b.key` selected from such a `b`.
 */
function lintEdge(c: TieContext, kind: WriteKind, table: string, e: Edge, ins: InsertRows) {
  const need = `${table} must tie ${e.column} to a ${e.parent} row of {org}${c.scope === 'org_mode' ? ' and {mode}' : ''}.`;
  if (kind === 'insert') {
    const at = ins?.columns.indexOf(e.column) ?? -1;
    if (!ins || at < 0 || ins.rows.length === 0) throw override(need);
    if (!ins.rows.every((r) => insertEdgeHeld(c, r[at] ?? '', e))) throw override(need);
    return;
  }
  if (!c.s.target || !edgeHeld(c, c.s.target, e, true)) throw override(need);
}

/**
 * The target ties of a write. `upsert` is the `DO UPDATE` of an insert, checked as an UPDATE of the target;
 * an org-bearing row it reaches had its pass tied when it was inserted, so its org and mode guard it.
 */
export function lintTarget(
  c: TieContext,
  kind: WriteKind,
  table: string,
  ins: InsertRows,
  columns: readonly string[] = ins?.columns ?? [],
  upsert = false,
): void {
  if (ORG_BEARING_TABLES.has(table) || columns.includes('org_id'))
    lintColumn(kind, table, c.s, 'org_id', 'org', ins);
  if (MODE_BEARING_TABLES.has(table) || columns.includes('mode'))
    lintColumn(kind, table, c.s, 'mode', 'mode', ins);
  if (c.holder) {
    const pin = HOLDER_PART_PINS[table];
    if (pin?.via === 'transfer') lintTransferPin(kind, table, c.s.text, pin.column, ins);
    else if (pin) lintColumn(kind, table, c.s, pin.column, 'pass', ins);
    else if (!PASS_BEARING_TABLES.has(table))
      throw override(`${table} is not written under a holder grant.`);
    else lintColumn(kind, table, c.s, 'pass_id', 'pass', ins);
    return;
  }
  if (c.scope === 'platform') return;
  if (PASS_BEARING_TABLES.has(table) && !(upsert && ORG_BEARING_TABLES.has(table)))
    lintEdge(c, kind, table, PASS_EDGE, ins);
  for (const e of PART_EDGES[table] ?? []) lintEdge(c, kind, table, e, ins);
}

/** Each `ON CONFLICT ... DO UPDATE SET` of an insert, as the UPDATE of the target it runs. */
export function upsertUpdates(text: string, table: string): string[] {
  const flat = depthZero(text);
  const out: string[] = [];
  for (const m of flat.matchAll(/\bDO\s+UPDATE\s+SET\b/gi)) {
    const from = (m.index ?? 0) + m[0].length;
    const rest = flat.slice(from);
    const stop = /\bON\s+CONFLICT\b|\bRETURNING\b/i.exec(rest)?.index ?? rest.length;
    out.push(`UPDATE ${table} SET ${text.slice(from, from + stop)}`);
  }
  return out;
}
