// Parts built by side builders (retention proofs, counters, history) that commit only in a grant's batch.
// A part is inert data; markers bind the grant row, and the lints below tie it to the grant's tenant.
import { AuthorityError } from './authority-error.ts';
import { defTied, type TieContext, tieMessage } from './authority-part-class.ts';
import { scopeOf } from './authority-part-scope.ts';
import {
  PART_EDGES,
  PART_EXEMPT,
  PART_READ_ORG,
  PART_SHARED_INSERTS,
  PLATFORM_PART_TABLES,
  PLATFORM_SHARED_TABLES,
} from './authority-part-tables.ts';
import { insertExpressions, lintTarget, upsertUpdates } from './authority-part-ties.ts';
import type { GrantScope } from './authority-principal.ts';
import {
  assertPlainParams,
  assertReadOnly,
  assertSqlText,
  depthZero,
  hasCommaJoin,
  hasConjunct,
  mapOutsideLiterals,
  stripLiterals,
  writeTargetsOf,
} from './authority-sqltext.ts';
import type { BuiltStatement } from './authority-statements.ts';
import {
  APPEND_ONLY_TABLES,
  AUTHORITY_TABLES,
  GUARDED_TABLES,
  HOLDER_PART_PINS,
  MODE_BEARING_TABLES,
  ORG_BEARING_TABLES,
  PASS_BEARING_TABLES,
  TRIGGER_WRITES_GUARDED,
} from './authority-tables.ts';
import type { SqlValue } from './db.ts';

export interface GrantPart {
  readonly kind: 'read' | 'write';
  readonly sql: string;
  readonly params: readonly SqlValue[];
  /** Inert race-test marker comment (`platform/race-tag.ts`), prefixed after the lint. */
  readonly tag?: string;
}

const RACE_TAG = /^\/\* race:[a-z0-9-]+ \*\/$/;
const tagOf = (tag: string | undefined): { tag?: string } => {
  if (tag === undefined) return {};
  if (!RACE_TAG.test(tag))
    throw new AuthorityError('GRANT_SCOPE_OVERRIDE', 'A part tag is a race marker.');
  return { tag };
};

/** A read-only SELECT whose tenant comes from `{org}` (`{grant}` for a platform grant). */
export const readPart = (
  sql: string,
  params: readonly SqlValue[] = [],
  tag?: string,
): GrantPart => ({
  kind: 'read',
  sql,
  params,
  ...tagOf(tag),
});
/** One write to a table outside the builder's guarded set; it must carry `{grant}`. */
export const writePart = (
  sql: string,
  params: readonly SqlValue[] = [],
  tag?: string,
): GrantPart => ({
  kind: 'write',
  sql,
  params,
  ...tagOf(tag),
});

const override = (message: string) => new AuthorityError('GRANT_SCOPE_OVERRIDE', message);
const banned = () =>
  new Set<string>([
    ...Object.keys(GUARDED_TABLES),
    ...AUTHORITY_TABLES,
    ...APPEND_ONLY_TABLES,
    ...TRIGGER_WRITES_GUARDED,
  ]);

// The markers read the grant row of `main`, so a CTE or alias in caller text cannot stand in for it.
export const MARKERS = {
  grant: 'EXISTS (SELECT 1 FROM main.authority_grants ag WHERE ag.id = ?)',
  org: '(SELECT ag.org_id FROM main.authority_grants ag WHERE ag.id = ?)',
  mode: '(SELECT ag.mode FROM main.authority_grants ag WHERE ag.id = ?)',
  pass: '(SELECT ag.target_id FROM main.authority_grants ag WHERE ag.id = ?)',
} as const;

const form = (column: string, marker: string) =>
  new RegExp(
    `\\b(?:\\w+\\.)?${column}\\s*=\\s*\\{${marker}\\}|\\{${marker}\\}\\s*=\\s*(?:\\w+\\.)?${column}\\b`,
    'g',
  );
const KNOWN_TABLES = () =>
  new Set<string>([
    ...banned(),
    ...ORG_BEARING_TABLES,
    ...MODE_BEARING_TABLES,
    ...PASS_BEARING_TABLES,
    ...Object.keys(HOLDER_PART_PINS),
    ...Object.keys(PART_EDGES),
    ...Object.keys(PART_EXEMPT),
    ...Object.keys(PART_READ_ORG),
    ...PLATFORM_PART_TABLES,
    ...PLATFORM_SHARED_TABLES,
  ]);

function lintPart(part: GrantPart, scope: GrantScope, holder: boolean): string {
  const text = assertSqlText(part.sql, 'A part');
  if (/\b(?:authority_grants|ag)\b/i.test(text))
    throw override('A part cannot name the grant table or its alias: use {grant}.');
  for (const m of text.matchAll(/\{([^}]*)\}/g))
    if (!(m[1] === 'grant' || m[1] === 'org' || m[1] === 'mode' || m[1] === 'pass'))
      throw override(`Unknown marker {${m[1]}} in a part.`);
  if (text.includes('{org}') && scope === 'platform')
    throw override('{org} needs a tenant: a platform grant has none.');
  if (text.includes('{mode}') && scope !== 'org_mode')
    throw override('{mode} needs an org_mode grant.');
  if (text.includes('{pass}') && !holder) throw override('{pass} is for holder grants.');
  assertPlainParams(text, 'A part');
  if ([...text.matchAll(/\?/g)].length !== part.params.length)
    throw new AuthorityError('GRANT_BAD_PURPOSE', 'A part has the wrong number of parameters.');
  if (hasCommaJoin(text)) throw override('A part joins with JOIN ... ON, not a comma.');
  const tables = KNOWN_TABLES();
  for (const m of text.matchAll(
    /\b([a-z_]\w*)\s*(?:\([^()]*\))?\s*AS\s*(?:NOT\s+)?(?:MATERIALIZED\s+)?\(/gi,
  ))
    if (tables.has((m[1] ?? '').toLowerCase())) throw override(`A CTE cannot shadow ${m[1]}.`);
  return text;
}

/** The text with the allowed tenant comparisons removed; no other org_id or mode may remain. */
function afterTenantForms(text: string): string {
  let rest = text.replace(/\bINSERT\s+(?:OR\s+\w+\s+)?INTO\s+\w+\s*\([^)]*\)/gi, 'INSERT INTO t');
  rest = rest.replace(form('org_id', 'org'), ' ').replace(form('mode', 'mode'), ' ');
  rest = rest.replace(/\{(?:grant|org|mode|pass)\}/g, ' ');
  if (/\b(?:org_id|mode)\b/i.test(rest))
    throw override('A part compares org_id and mode only to {org} and {mode}.');
  return rest;
}

/** Every table a read names, at any level, carries its own tenant tie at its own level. */
function lintRead(part: GrantPart, text: string, scope: GrantScope, holder: boolean): void {
  assertReadOnly(part.sql, 'A read part');
  if (!/^\s*(?:select|with)\b/i.test(text)) throw override('A read part is a SELECT.');
  if (!text.includes('{org}') && !(scope === 'platform' && text.includes('{grant}')))
    throw override('A read part takes its tenant from {org}.');
  afterTenantForms(text);
  const s = scopeOf(text);
  if (scope === 'platform') return;
  const c: TieContext = { s, scope, holder };
  for (const d of s.defs) if (!defTied(c, d)) throw override(tieMessage(d, c));
}

function lintWrite(text: string, scope: GrantScope, holder: boolean): string {
  const targets = writeTargetsOf(text);
  const [target] = targets;
  if (targets.length !== 1 || !target) throw override('A write part has exactly one write target.');
  const { kind, table } = target;
  const platformOnly =
    scope !== 'platform' &&
    (PLATFORM_PART_TABLES.includes(table) ||
      (PLATFORM_SHARED_TABLES.includes(table) &&
        !(kind === 'insert' && table in PART_SHARED_INSERTS)));
  if (banned().has(table) || platformOnly)
    throw new AuthorityError(
      'GRANT_UNGUARDED_TABLE',
      platformOnly
        ? `${table} is platform data: only a platform grant writes it.`
        : `${table} is written through the typed builder, not a part.`,
    );
  if (!KNOWN_TABLES().has(table))
    throw override(`${table} is on no table list, so a part cannot write it.`);
  // REPLACE deletes the row holding any conflicting key, whoever owns it, before the new row's ties count.
  if (/\bOR\s+REPLACE\b|\bREPLACE\s+INTO\b/i.test(text))
    throw override('A write part cannot REPLACE: use ON CONFLICT DO UPDATE.');
  // A rowid names a row by position, outside every tie: it could reach another tenant's row.
  if (/\b(?:rowid|oid|_rowid_)\b/i.test(text))
    throw override('A write part cannot name rowid, oid or _rowid_.');
  if (!hasConjunct(text, /\{grant\}/g))
    throw override('A write part must carry {grant} as a conjunct.');
  // insertExpressions reads the first SELECT only, so a compound would hide later rows from the ties.
  // INTERSECT only narrows the first SELECT's rows.
  if (kind === 'insert' && /\b(?:UNION|EXCEPT)\b/i.test(depthZero(text)))
    throw override('An insert part selects from one SELECT: no UNION or EXCEPT.');
  const s = scopeOf(text);
  const c: TieContext = { s, scope, holder };
  const ins = kind === 'insert' ? insertExpressions(text) : null;
  lintTarget(c, kind, table, ins);
  if (kind === 'insert' && !(table in PART_EXEMPT))
    for (const update of upsertUpdates(text, table))
      lintTarget({ ...c, s: scopeOf(update) }, 'update', table, null, ins?.columns ?? [], true);
  // Every other table the write reads (a source, a scalar or RETURNING subquery, a CTE body) is tied too;
  // an EXISTS or IN body only narrows the rows it touches.
  if (scope !== 'platform')
    for (const d of s.defs)
      if (d !== s.target && !d.filter && !defTied(c, d)) throw override(tieMessage(d, c));
  afterTenantForms(text);
  return table;
}

/** Validates a part and expands its markers, binding the grant id at each marker's position. */
export function buildPart(
  grantId: string,
  scope: GrantScope,
  part: GrantPart,
  options: { holder?: boolean; onWrite?: (table: string) => void } = {},
): BuiltStatement {
  const holder = options.holder === true;
  const text = lintPart(part, scope, holder);
  if (part.kind === 'read') lintRead(part, text, scope, holder);
  else {
    // `onWrite?.(lintWrite(...))` would skip the lint when no callback is passed.
    const table = lintWrite(text, scope, holder);
    options.onWrite?.(table);
  }
  const params: SqlValue[] = [];
  let i = 0;
  const sql = mapOutsideLiterals(part.sql, (seg) =>
    seg.replace(/\?|\{(grant|org|mode|pass)\}/g, (m, name?: keyof typeof MARKERS) => {
      if (name) {
        params.push(grantId);
        return MARKERS[name];
      }
      params.push(part.params[i++] ?? null);
      return m;
    }),
  );
  stripLiterals(sql);
  return {
    sql: part.tag ? `${part.tag} ${sql}` : sql,
    params,
    ...(part.kind === 'read' ? { read: true as const } : {}),
  };
}
