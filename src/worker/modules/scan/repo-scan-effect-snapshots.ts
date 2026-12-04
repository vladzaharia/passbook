import { type SqlValue, stmt } from '../../platform/db.ts';
import type { PresenceRow } from './admission-types.ts';
import { marks } from './occupancy/repo.ts';
import { RACE_GATE_SNAPSHOT } from './race-tags.ts';
import type { GateKey } from './repo-gates.ts';
import type {
  ScanEffectSnapshot,
  ScanGateSnapshot,
  ScanPresenceSnapshot,
} from './repo-scan-effect.ts';
import { type PassRef, type SpecPass, specParams, withSpec } from './repo-spec-pass.ts';

type Predicate = { sql: string; params: SqlValue[] };

export function presenceSnapshot(row: PresenceRow | null): ScanPresenceSnapshot | null {
  return (
    row && {
      passId: row.pass_id,
      orgId: row.org_id,
      scope: row.scope,
      state: row.state,
      tracking: row.tracking,
      enteredAt: row.entered_at,
      firstAt: row.first_at,
      lastEntryAt: row.last_entry_at,
      lastScanId: row.last_scan_id,
      prevState: row.prev_state,
      prevTracking: row.prev_tracking,
      prevEnteredAt: row.prev_entered_at,
      prevFirstAt: row.prev_first_at,
      prevLastEntryAt: row.prev_last_entry_at,
      prevScanId: row.prev_scan_id,
    }
  );
}

const gateFields = [
  ['g.pass_id', 'passId'],
  ['g.action_id', 'actionId'],
  ['g.scope', 'scope'],
  ['g.org_id', 'orgId'],
  ['g.mode', 'mode'],
  ['g.template_id', 'templateId'],
  ['g.kind', 'kind'],
  ['g.state', 'state'],
  ['g.count', 'count'],
  ['g.first_at', 'firstAt'],
  ['g.last_at', 'lastAt'],
  ['g.last_scan_id', 'lastScanId'],
  ['g.prev_state', 'prevState'],
  ['g.prev_last_at', 'prevLastAt'],
  ['g.prev_scan_id', 'prevScanId'],
  ['h.state', 'holderState'],
  ['h.undone_by', 'holderUndoneBy'],
] as const;
const presenceFields = [
  ['p.pass_id', 'passId'],
  ['p.org_id', 'orgId'],
  ['p.scope', 'scope'],
  ['p.state', 'state'],
  ['p.tracking', 'tracking'],
  ['p.entered_at', 'enteredAt'],
  ['p.first_at', 'firstAt'],
  ['p.last_entry_at', 'lastEntryAt'],
  ['p.last_scan_id', 'lastScanId'],
  ['p.prev_state', 'prevState'],
  ['p.prev_tracking', 'prevTracking'],
  ['p.prev_entered_at', 'prevEnteredAt'],
  ['p.prev_first_at', 'prevFirstAt'],
  ['p.prev_last_entry_at', 'prevLastEntryAt'],
  ['p.prev_scan_id', 'prevScanId'],
] as const;
const jsonObject = (fields: readonly (readonly [string, string])[]) =>
  `json_object(${fields.map(([column, key]) => `'${key}',${column}`).join(',')})`;
const matches = (fields: readonly (readonly [string, string])[]) =>
  fields
    .map(([column, key]) => `${column} IS json_extract(snapshot.value,'$.${key}')`)
    .join(' AND ');

export type ObservedScanEffect = Pick<ScanEffectSnapshot, 'gateBefore' | 'presenceBefore'>;
interface ScanEffectRow {
  gate: string | null;
  presence: string | null;
}

/** Both rows are observed by one bounded query, before the MAC is computed. */
export function readScanEffectStmt(
  db: D1Database,
  gate: GateKey,
  presenceScope: string,
): D1PreparedStatement {
  return stmt(
    db,
    `${RACE_GATE_SNAPSHOT} SELECT (SELECT ${jsonObject(gateFields)} FROM scan_gates g
      LEFT JOIN scans h ON h.id=g.last_scan_id WHERE g.pass_id=? AND g.action_id=? AND g.scope=?) AS gate,
      (SELECT ${jsonObject(presenceFields)} FROM scan_presence p WHERE p.pass_id=? AND p.scope=?) AS presence`,
    [gate.passId, gate.actionId, gate.scope, gate.passId, presenceScope],
  );
}

/** The scopes a speculative effect read covers: no scope, the event scopes, and the venue day. */
export function specEffectScopes(eventIds: readonly (string | null | undefined)[], day: string) {
  return [...new Set(['', ...eventIds.flatMap((id) => (id ? [`event:${id}`] : [])), `day:${day}`])];
}

/** The holder columns of `heldGateHolderStmt`, as one gate row carries them. */
export interface HeldHolderRow {
  last_at: number;
  gate_scan_id: string | null;
  scan_id: string | null;
  at: number | null;
  scan_state: string | null;
  action_id: string | null;
  scanner_id: string | null;
  staff_id: string | null;
  override_of: string | null;
  scanner_name: string | null;
  staff_name: string | null;
}
const HOLDER_COLUMNS = [
  'last_at',
  'gate_scan_id',
  'scan_id',
  'at',
  'scan_state',
  'action_id',
  'scanner_id',
  'staff_id',
  'override_of',
  'scanner_name',
  'staff_name',
] as const;

/**
 * Every gate row of the pass in `scopes` (with its holder, as `heldGateHolderStmt` reads it) and every
 * presence row in them, in one statement: the action and presence scope are chosen after the batch by
 * `specEffectFromRows`. The same rows as `readScanEffectStmt` and `heldGateHolderStmt`, per key.
 */
export function readScanEffectsStmt(
  db: D1Database,
  pass: PassRef,
  scopes: readonly string[],
  spec: SpecPass | null,
): D1PreparedStatement {
  const nulls = HOLDER_COLUMNS.map((c) => `NULL AS ${c}`).join(', ');
  return stmt(
    db,
    `${RACE_GATE_SNAPSHOT} ${withSpec(spec)}
    SELECT 'gate' AS k, g.scope AS scope, g.action_id AS gate_action_id, ${jsonObject(gateFields)} AS snap,
      g.last_at AS last_at, g.last_scan_id AS gate_scan_id, h.id AS scan_id, h.at AS at,
      h.state AS scan_state, h.action_id AS action_id, h.scanner_id AS scanner_id, h.staff_id AS staff_id,
      h.override_of AS override_of, sc.name AS scanner_name, st.name AS staff_name
    FROM scan_gates g LEFT JOIN scans h ON h.id=g.last_scan_id
    LEFT JOIN scanners sc ON sc.id=h.scanner_id LEFT JOIN scan_staff st ON st.id=h.staff_id
    WHERE g.pass_id=${pass.sql} AND g.scope IN (${marks(scopes.length)})
    UNION ALL SELECT 'presence', p.scope, NULL, ${jsonObject(presenceFields)}, ${nulls}
    FROM scan_presence p WHERE p.pass_id=${pass.sql} AND p.scope IN (${marks(scopes.length)})`,
    [...specParams(spec), ...pass.params, ...scopes, ...pass.params, ...scopes],
  );
}

interface SpecEffectRow extends Partial<HeldHolderRow> {
  k: 'gate' | 'presence';
  scope: string;
  gate_action_id: string | null;
  snap: string;
}

/**
 * Pick the gate, its holder and the presence of an action out of `readScanEffectsStmt`. Null (a miss)
 * when a scope is not one the read covered, or a row is not the pass's; an absent row is a valid state.
 */
export function specEffectFromRows(
  rows: readonly SpecEffectRow[],
  gate: GateKey,
  presenceScope: string,
  scopes: readonly string[],
): { observed: ObservedScanEffect; holder: HeldHolderRow[] } | null {
  if (!scopes.includes(gate.scope) || !scopes.includes(presenceScope)) return null;
  const gateRow = rows.find(
    (r) => r.k === 'gate' && r.gate_action_id === gate.actionId && r.scope === gate.scope,
  );
  const presenceRow = rows.find((r) => r.k === 'presence' && r.scope === presenceScope);
  const gateBefore = gateRow ? (JSON.parse(gateRow.snap) as ScanGateSnapshot) : null;
  const presenceBefore = presenceRow
    ? (JSON.parse(presenceRow.snap) as ScanPresenceSnapshot)
    : null;
  if (
    (gateBefore && gateBefore.passId !== gate.passId) ||
    (presenceBefore && presenceBefore.passId !== gate.passId)
  )
    return null;
  return {
    observed: { gateBefore, presenceBefore },
    holder: gateRow
      ? [
          Object.fromEntries(
            HOLDER_COLUMNS.map((c) => [c, gateRow[c] ?? null]),
          ) as unknown as HeldHolderRow,
        ]
      : [],
  };
}

function scanEffectFromRow(row: ScanEffectRow | null): ObservedScanEffect {
  if (!row) throw new Error('Missing scan effect snapshot');
  return {
    gateBefore: row.gate === null ? null : (JSON.parse(row.gate) as ScanGateSnapshot),
    presenceBefore:
      row.presence === null ? null : (JSON.parse(row.presence) as ScanPresenceSnapshot),
  };
}

/** Decode the matching statement result when the preflight is batched with other fences. */
export function scanEffectFromResult(result: D1Result | undefined): ObservedScanEffect {
  return scanEffectFromRow((result?.results?.[0] ?? null) as ScanEffectRow | null);
}

export async function readScanEffect(
  db: D1Database,
  gate: GateKey,
  presenceScope: string,
): Promise<ObservedScanEffect> {
  return scanEffectFromRow(
    await readScanEffectStmt(db, gate, presenceScope).first<ScanEffectRow>(),
  );
}

export function samePresence(
  a: ScanPresenceSnapshot | null,
  b: ScanPresenceSnapshot | null,
): boolean {
  if (a === null || b === null) return a === b;
  return presenceFields.every(([, key]) => a[key] === b[key]);
}

export function gateSnapshotPredicate(gate: GateKey, expected: ScanGateSnapshot | null): Predicate {
  const keys = [gate.passId, gate.actionId, gate.scope];
  const where = 'g.pass_id=? AND g.action_id=? AND g.scope=?';
  if (!expected)
    return { sql: `NOT EXISTS (SELECT 1 FROM scan_gates g WHERE ${where})`, params: keys };
  return {
    sql: `EXISTS (SELECT 1 FROM scan_gates g LEFT JOIN scans h ON h.id=g.last_scan_id
      CROSS JOIN (SELECT ? AS value) snapshot WHERE ${where} AND ${matches(gateFields)})`,
    params: [JSON.stringify(expected), ...keys],
  };
}

export function presenceSnapshotPredicate(
  passId: string,
  scope: string,
  expected: ScanPresenceSnapshot | null,
): Predicate {
  const where = 'p.pass_id=? AND p.scope=?';
  if (!expected)
    return {
      sql: `NOT EXISTS (SELECT 1 FROM scan_presence p WHERE ${where})`,
      params: [passId, scope],
    };
  return {
    sql: `EXISTS (SELECT 1 FROM scan_presence p CROSS JOIN (SELECT ? AS value) snapshot
      WHERE ${where} AND ${matches(presenceFields)})`,
    params: [JSON.stringify(expected), passId, scope],
  };
}

export function effectPredicate(
  gate: GateKey,
  presenceScope: string,
  gateState: ScanGateSnapshot | null,
  presence: ScanPresenceSnapshot | null,
): Predicate {
  const g = gateSnapshotPredicate(gate, gateState);
  const p = presenceSnapshotPredicate(gate.passId, presenceScope, presence);
  return { sql: `(${g.sql}) AND (${p.sql})`, params: [...g.params, ...p.params] };
}
