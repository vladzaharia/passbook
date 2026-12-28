// Which tie a table needs in a part, and whether one reference of the part holds it.
import { AuthorityError } from './authority-error.ts';
import {
  type Def,
  equalities,
  markerTied,
  memberships,
  type PartScope,
  topValue,
} from './authority-part-scope.ts';
import {
  PART_EDGES,
  PART_EXEMPT,
  PART_READ_ORG,
  PART_REFS,
  PLATFORM_PART_TABLES,
  PLATFORM_SHARED_TABLES,
} from './authority-part-tables.ts';
import type { GrantScope } from './authority-principal.ts';
import {
  AUTHORITY_TABLES,
  type Edge,
  GUARDED_TABLES,
  HOLDER_PART_PINS,
  MODE_BEARING_TABLES,
  ORG_BEARING_TABLES,
  PASS_BEARING_TABLES,
  TRIGGER_WRITES_GUARDED,
} from './authority-tables.ts';

const override = (message: string) => new AuthorityError('GRANT_SCOPE_OVERRIDE', message);

export interface TieContext {
  readonly s: PartScope;
  readonly scope: GrantScope;
  readonly holder: boolean;
}

type TieClass =
  | { kind: 'free' }
  | { kind: 'org'; column: string; mode: boolean }
  | { kind: 'edge' };
const FREE: TieClass = { kind: 'free' };

export const PASS_EDGE: Edge = { column: 'pass_id', parent: 'passes', key: 'id' };

export function edgesOf(table: string): Edge[] {
  const out = [...(GUARDED_TABLES[table]?.edges ?? []), ...(PART_EDGES[table] ?? [])];
  if (PASS_BEARING_TABLES.has(table) && !out.some((e) => e.column === 'pass_id'))
    out.push(PASS_EDGE);
  return out;
}

/** The tie a reference to `table` needs; a table a tenant part may not name is refused here. */
export function classOf(table: string, ctes: ReadonlySet<string>): TieClass {
  if (ctes.has(table)) return FREE;
  const g = GUARDED_TABLES[table];
  if (g?.org === 'org_id' || g?.org === 'id')
    return { kind: 'org', column: g.org, mode: !!g.mode || MODE_BEARING_TABLES.has(table) };
  if (g?.org === null && g.edges) return { kind: 'edge' };
  if (g) throw override(`${table} cannot be read in a part.`);
  const read = PART_READ_ORG[table];
  if (ORG_BEARING_TABLES.has(table) || read)
    return { kind: 'org', column: 'org_id', mode: MODE_BEARING_TABLES.has(table) || !!read?.mode };
  if (PART_EDGES[table] || PASS_BEARING_TABLES.has(table)) return { kind: 'edge' };
  if (
    PLATFORM_SHARED_TABLES.includes(table) ||
    table in PART_EXEMPT ||
    table in HOLDER_PART_PINS ||
    table === 'retired_api_key_ids'
  )
    return FREE;
  if (PLATFORM_PART_TABLES.includes(table) || TRIGGER_WRITES_GUARDED.includes(table))
    throw override(`${table} is platform data: a tenant part cannot name it.`);
  if ((AUTHORITY_TABLES as readonly string[]).includes(table))
    throw override(`${table} is the engine's own: a part cannot name it.`);
  throw override(`${table} is on no table list, so a part cannot name it.`);
}

const holderPin = (c: TieContext, d: Def, strict: boolean) =>
  d.table === 'passes'
    ? markerTied(c.s, d, 'id', 'pass', strict)
    : (PASS_BEARING_TABLES.has(d.table) || GUARDED_TABLES[d.table]?.pass === 'pass_id') &&
      markerTied(c.s, d, 'pass_id', 'pass', strict);

/** The tenant tie of `d`: its org (and mode) terms, its pass under a holder grant, or a tied parent. */
export function defTied(c: TieContext, d: Def, strict = false, seen = new Set<Def>()): boolean {
  const cls = classOf(d.table, c.s.ctes);
  if (cls.kind === 'free') return true;
  if (c.holder && holderPin(c, d, strict)) return true;
  if (cls.kind === 'org')
    return (
      (markerTied(c.s, d, cls.column, 'org', strict) &&
        (c.scope !== 'org_mode' || !cls.mode || markerTied(c.s, d, 'mode', 'mode', strict))) ||
      (!strict && refHeld(c, d, seen))
    );
  return edgesOf(d.table).some((e) => edgeHeld(c, d, e, strict, seen));
}

/** `d.id = b.column` for a tied `b` that PART_REFS lets reference `d`'s table. */
function refHeld(c: TieContext, d: Def, seen: Set<Def>): boolean {
  const ref = PART_REFS[d.table];
  if (!ref || seen.has(d)) return false;
  const next = new Set(seen).add(d);
  return equalities(c.s, d, 'id').some(
    (v) => v.b.table === ref.from && v.c === ref.column && defTied(c, v.b, false, next),
  );
}

/**
 * Whether `b.col` names a tied parent row of edge `e`: `b` is the parent and `col` its key, or `b` is a child
 * whose own edge at `col` reaches the same parent key and is held.
 */
function viaHeld(
  c: TieContext,
  b: Def,
  col: string,
  e: Edge,
  strict: boolean,
  seen: Set<Def>,
): boolean {
  if (seen.has(b)) return false;
  if (b.table === e.parent && col === e.key && !c.s.ctes.has(b.table))
    return defTied(c, b, strict, seen);
  const next = edgesOf(b.table).find(
    (x) => x.column === col && x.parent === e.parent && x.key === e.key,
  );
  return !!next && !c.s.ctes.has(b.table) && edgeHeld(c, b, next, strict, seen);
}

/** `d.column` equals a tied parent key: `d.col = b.key` or `d.col IN (SELECT b.key FROM parent b ...)`. */
export function edgeHeld(
  c: TieContext,
  d: Def,
  e: Edge,
  strict = false,
  seen = new Set<Def>(),
): boolean {
  const next = new Set(seen).add(d);
  return [...equalities(c.s, d, e.column), ...memberships(c.s, d, e.column)].some((v): boolean =>
    viaHeld(c, v.b, v.c, e, strict, next),
  );
}

/** An insert's value for an edge column is `b.key` of a tied parent row the insert selects from. */
export function insertEdgeHeld(c: TieContext, value: string, e: Edge): boolean {
  const v = topValue(c.s, value);
  return !!v && viaHeld(c, v.b, v.c, e, true, new Set());
}

export function tieMessage(d: Def, c: TieContext): string {
  const cls = classOf(d.table, c.s.ctes);
  if (cls.kind === 'org')
    return `${d.table} is read with ${d.alias}.${cls.column} = {org}${c.scope === 'org_mode' && cls.mode ? ` and ${d.alias}.mode = {mode}` : ''} as a conjunct.`;
  const parents = edgesOf(d.table).map((e) => `${e.column} = ${e.parent}.${e.key}`);
  return `${d.table} is reached through a tied parent row (${parents.join(' or ')}).`;
}
