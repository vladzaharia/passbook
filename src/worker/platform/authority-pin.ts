// The pass pin of a holder grant: it writes rows of its own pass and nothing else (builder-ext design 8.2).
import { AuthorityError } from './authority-error.ts';
import { SetExpr, type WhereValue } from './authority-expr.ts';
import type { Principal } from './authority-principal.ts';
import type { TableScope } from './authority-tables.ts';
import type { SqlValue } from './db.ts';

const override = (message: string) => new AuthorityError('GRANT_SCOPE_OVERRIDE', message);

/** The one purpose through which a holder writes `scan_staff`, and the only columns it may set. */
export const HOLDER_BADGE_PIN_PURPOSE = 'org_mode.scan.staff.holder_badge_pin';

/** `scan_staff` has no pass column: only `update()` may reach it under a pinned grant, and only as a badge PIN. */
export function staffWriteGuard(
  purpose: string,
  pinned: boolean,
  table: string,
  staffPin: boolean,
) {
  if (pinned && table === 'scan_staff' && !staffPin)
    throw override('scan_staff is not written under a pinned grant except by update().');
  if (purpose === HOLDER_BADGE_PIN_PURPOSE && table !== 'scan_staff')
    throw override('The badge PIN purpose writes scan_staff only.');
}

const BADGE_PIN_COLUMNS = [
  'badge_pin_hash',
  'badge_pin_set_at',
  'badge_pin_mac_version',
  'updated_at',
];

/**
 * `scan_staff` has no pass column. A holder grant of the badge-PIN purpose updates the badge PIN columns
 * of a person its pass is actively linked to (`pinPredicate`), and nothing else: no insert, delete, join,
 * counter, other column, or returned column.
 */
export function holderStaffUpdate(
  principal: Principal,
  purpose: string,
  o: {
    set?: Record<string, unknown>;
    inc?: string[];
    where: Record<string, unknown>;
    returning?: string[];
  },
): void {
  if (principal.kind !== 'holder' || purpose !== HOLDER_BADGE_PIN_PURPOSE)
    throw override('scan_staff is written by a holder only through the badge PIN purpose.');
  const columns = Object.keys(o.set ?? {});
  if (
    (o.inc?.length ?? 0) > 0 ||
    columns.length === 0 ||
    columns.some((c) => !BADGE_PIN_COLUMNS.includes(c)) ||
    Object.keys(o.where).some((c) => c !== 'id') ||
    (o.returning ?? []).some((c) => c !== 'id')
  )
    throw override('A holder sets only the badge PIN columns of one person, by id.');
  const set = o.set ?? {};
  const hash = set.badge_pin_hash;
  const at = set.badge_pin_set_at;
  const version = set.badge_pin_mac_version;
  const stamp = set.updated_at;
  // The hash always comes with its stamp and root version (the epoch trigger needs the stamp), and is never cleared.
  if (
    typeof o.where.id !== 'string' ||
    typeof hash !== 'string' ||
    hash === '' ||
    typeof at !== 'number' ||
    !Number.isInteger(version) ||
    (stamp !== undefined &&
      typeof stamp !== 'number' &&
      !(stamp instanceof SetExpr && stamp.kind === 'max_now'))
  )
    throw override('A holder sets a badge PIN hash with its time and version, never clears it.');
}

/** Under a holder grant a table must declare its pass column. */
export function holderTable(
  t: TableScope,
  table: string,
  pin: string | undefined,
  staffUpdate = false,
): void {
  if (pin !== undefined && !t.pass && !(staffUpdate && table === 'scan_staff'))
    throw override(`${table} is not written under a pinned (holder or join) grant.`);
}

/**
 * The SQL pin of an update, delete or joined parent. `outbox` carries its pass only on rows made for a
 * pass; the issuance delivery that owns the outbox row is the other proof.
 */
export function pinPredicate(
  t: TableScope,
  table: string,
  alias: string,
  pin: string | undefined,
): string {
  if (pin === undefined) return '';
  // The person's active link on the grant's pass, in the grant's org. Live only: the person's PIN is one
  // for both modes (`scan_staff` has no mode), so a Test badge never sets it.
  if (table === 'scan_staff')
    return ` AND EXISTS (SELECT 1 FROM scan_staff_badges b WHERE b.staff_id = ${alias}.id AND b.pass_id = g.target_id AND b.org_id = g.org_id AND b.mode = g.mode AND b.mode = 'live' AND b.ended_at IS NULL)`;
  if (!t.pass) return '';
  if (table === 'outbox')
    return ` AND (${alias}.pass_id = g.target_id OR EXISTS (SELECT 1 FROM pass_issuance_deliveries d WHERE d.outbox_id = ${alias}.id AND d.pass_id = g.target_id))`;
  return ` AND g.target_id = ${alias}.${t.pass}`;
}

/** A `where` that names the pass column may name only the grant's pass. */
export function pinWhere(
  t: TableScope,
  table: string,
  where: Record<string, WhereValue>,
  pin: string | undefined,
): void {
  if (pin === undefined || !t.pass || !(t.pass in where)) return;
  if (where[t.pass] !== pin) throw override(`${table}.${t.pass} is pinned to the grant's pass.`);
}

/** An insert names the grant's pass: JS check on the value, and the SQL carries `g.target_id` too. */
export function pinInsert(
  t: TableScope,
  table: string,
  columns: string[],
  values: SqlValue[],
  copy: Record<string, string> | undefined,
  pin: string | undefined,
): { sql: string; params: SqlValue[] } {
  if (pin === undefined) return { sql: '', params: [] };
  holderTable(t, table, pin);
  const pass = t.pass ?? '';
  const at = columns.indexOf(pass);
  const source = copy?.[pass];
  if (at >= 0 && values[at] === pin) return { sql: ' AND g.target_id = ?', params: [pin] };
  if (at < 0 && source !== undefined) return { sql: ` AND g.target_id = s.${source}`, params: [] };
  throw override(`${table}.${pass} must be the grant's pass.`);
}

/** A join link only creates: it never changes or deletes a row. */
export function joinOnlyInserts(p: Principal, what: string): void {
  if (p.kind === 'join') throw override(`A join grant only inserts, not ${what}.`);
}

/** The ledger row of a join grant names the grant's own link and generation. */
export function joinLedgerRow(
  p: Principal,
  table: string,
  columns: string[],
  values: SqlValue[],
): void {
  if (p.kind !== 'join' || table.toLowerCase() !== 'join_issues') return;
  const at = (c: string) => values[columns.indexOf(c)];
  if (at('link_id') !== p.linkId || at('link_generation') !== p.generation)
    throw override('A join issue names its own link and generation.');
}

/** The pass a grant is pinned to: a holder's pass, or the pass a join link makes (its target). */
export const pinOf = (p: Principal, target: string | undefined): string | undefined =>
  p.kind === 'holder' ? p.passId : p.kind === 'join' ? target : undefined;

/** Whether this update is a holder's badge PIN write on `scan_staff`; when it is, it has passed `holderStaffUpdate`. */
export function holderStaffPin(
  principal: Principal,
  purpose: string,
  pin: string | undefined,
  table: string,
  options: Parameters<typeof holderStaffUpdate>[2],
): boolean {
  const staffPin = pin !== undefined && table === 'scan_staff';
  if (staffPin) holderStaffUpdate(principal, purpose, options);
  return staffPin;
}
