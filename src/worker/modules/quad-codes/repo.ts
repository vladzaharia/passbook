import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { exists, type GrantCond, notExists } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import type { QuadSource } from './derive.ts';

/** A row ready to insert: planned before the grant, since planning is async and grant methods are not. */
export interface QuadPlan {
  id: string;
  orgId: string;
  mode: Mode;
  source: QuadSource;
  passId: string;
  printId: string | null;
  ref: string;
  gen: number;
  salt: number;
  keyVersion: number;
  expiresAt: number | null;
}

/** A pass that may not hold a static code: its live static row is retired and none is added. */
export interface QuadRetirePlan {
  retireOnly: true;
  passId: string;
}

export type PassQuadPlan = QuadPlan | QuadRetirePlan;

const COLUMNS = [
  'id',
  'source',
  'pass_id',
  'print_id',
  'quad_ref',
  'gen',
  'salt',
  'key_version',
  'expires_at',
  'created_at',
];

/**
 * Inserts a planned row. With `digest` (a pass's scan-code column) it lands only while the pass row still
 * carries that digest, so a rotation that moved first leaves it out, as do the `also` conditions. A static
 * `pass` row also lands only while the pass neither rolls nor holds a guest code (see `staticQuadEligible`).
 */
export function insertQuadRow(
  g: Grant,
  plan: QuadPlan,
  now: number,
  digest?: string,
  also: GrantCond[] = [],
): GrantedStatement {
  const when = [
    ...also,
    ...(digest ? [exists('passes', { id: plan.passId, scan_code: digest })] : []),
    ...(plan.source === 'pass'
      ? [
          notExists('pass_rolling', { pass_id: plan.passId }),
          notExists('pass_quad_codes', { pass_id: plan.passId, source: 'guest' }),
        ]
      : []),
  ];
  return g.insertSelect(
    'pass_quad_codes',
    COLUMNS,
    [
      plan.id,
      plan.source,
      plan.passId,
      plan.printId,
      plan.ref,
      plan.gen,
      plan.salt,
      plan.keyVersion,
      plan.expiresAt,
      now,
    ],
    when.length > 0 ? { when } : undefined,
  );
}

/** Retires the live rows of a pass's source (one print's, when `printId` is given). The reference stays reserved. */
export function retireQuadRows(
  g: Grant,
  passId: string,
  source: QuadSource,
  now: number,
  printId?: string,
): GrantedStatement {
  return g.update('pass_quad_codes', {
    set: { retired_at: now },
    where: {
      pass_id: passId,
      source,
      retired_at: null,
      ...(printId ? { print_id: printId } : {}),
    },
  });
}

/**
 * A new scan code's row: retires the pass's live row and adds the planned one, in the batch of the pass update.
 * Both land only while the pass carries this digest at `version`.
 */
export function rotateQuadRow(
  g: Grant,
  plan: PassQuadPlan,
  digest: string,
  version: number,
  now: number,
): void {
  g.update('pass_quad_codes', {
    set: { retired_at: now },
    where: { pass_id: plan.passId, source: 'pass', retired_at: null },
    when: [exists('passes', { id: plan.passId, scan_code: digest, version })],
  });
  if (!('retireOnly' in plan)) insertQuadRow(g, plan, now, digest);
}

/** Which of these references are taken, retired rows included. */
export async function takenRefs(
  db: D1Database,
  orgId: string,
  mode: Mode,
  refs: string[],
): Promise<Set<string>> {
  if (refs.length === 0) return new Set();
  const marks = refs.map(() => '?').join(', ');
  const rows = await all<{ quad_ref: string }>(
    db,
    `SELECT quad_ref FROM pass_quad_codes WHERE org_id = ? AND mode = ? AND quad_ref IN (${marks})`,
    [orgId, mode, ...refs],
  );
  return new Set(rows.map((r) => r.quad_ref));
}

export interface QuadRow {
  id: string;
  gen: number;
  salt: number;
  keyVersion: number;
  expiresAt: number | null;
}

export interface QuadRowRaw {
  id: string;
  gen: number;
  salt: number;
  key_version: number;
  expires_at: number | null;
}

export const toRow = (r: QuadRowRaw): QuadRow => ({
  id: r.id,
  gen: r.gen,
  salt: r.salt,
  keyVersion: r.key_version,
  expiresAt: r.expires_at,
});

/** The live row of a pass's source (a print's, when `printId` is given), or null. */
export async function liveQuadRow(
  db: D1Database,
  orgId: string,
  passId: string,
  source: QuadSource,
  printId: string | null = null,
): Promise<QuadRow | null> {
  const row = await first<QuadRowRaw>(
    db,
    `SELECT id, gen, salt, key_version, expires_at FROM pass_quad_codes
     WHERE org_id = ? AND pass_id = ? AND source = ? AND COALESCE(print_id, '') = ? AND retired_at IS NULL`,
    [orgId, passId, source, printId ?? ''],
  );
  return row ? toRow(row) : null;
}

/** The highest generation ever used by a pass's source, retired rows included; -1 when none. */
export async function topGen(
  db: D1Database,
  orgId: string,
  passId: string,
  source: QuadSource,
): Promise<number> {
  const row = await first<{ g: number | null }>(
    db,
    `SELECT MAX(gen) AS g FROM pass_quad_codes WHERE org_id = ? AND pass_id = ? AND source = ?`,
    [orgId, passId, source],
  );
  return row?.g ?? -1;
}

/** The live rows of a pass's prints, by print id. */
export async function livePrintQuadRows(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<Map<string, QuadRow>> {
  const rows = await all<QuadRowRaw & { print_id: string }>(
    db,
    `SELECT id, print_id, gen, salt, key_version, expires_at FROM pass_quad_codes
     WHERE org_id = ? AND pass_id = ? AND source = 'print' AND retired_at IS NULL`,
    [orgId, passId],
  );
  return new Map(rows.map((r) => [r.print_id, toRow(r)]));
}

/** Passes of an org after `after` with no live pass-source row, in id order. */
export async function passesWithoutQuad(
  db: D1Database,
  orgId: string,
  after: string,
  limit: number,
): Promise<{ id: string; mode: Mode; scanCode: string | null }[]> {
  const rows = await all<{ id: string; mode: Mode; scan_code: string | null }>(
    db,
    `SELECT p.id, p.mode, p.scan_code FROM passes p
     WHERE p.org_id = ? AND p.id > ? AND p.scan_code IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pass_rolling r WHERE r.pass_id = p.id)
       AND NOT EXISTS (SELECT 1 FROM pass_quad_codes g WHERE g.pass_id = p.id AND g.source = 'guest')
       AND NOT EXISTS (SELECT 1 FROM pass_quad_codes q WHERE q.pass_id = p.id AND q.source = 'pass' AND q.retired_at IS NULL)
     ORDER BY p.id LIMIT ?`,
    [orgId, after, limit],
  );
  return rows.map((r) => ({ id: r.id, mode: r.mode, scanCode: r.scan_code }));
}

/** Active prints of an org with no live print row, in id order. A row written drops out of the next read. */
export async function printsWithoutQuad(
  db: D1Database,
  orgId: string,
  limit: number,
): Promise<
  { id: string; passId: string; codePassId: string | null; mode: Mode; keyVersion: number }[]
> {
  const rows = await all<{
    id: string;
    pass_id: string;
    code_pass_id: string | null;
    mode: Mode;
    code_key_version: number;
  }>(
    db,
    `SELECT p.id, p.pass_id, p.code_pass_id, p.mode, p.code_key_version FROM pass_prints p
     WHERE p.org_id = ? AND p.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM pass_quad_codes q WHERE q.print_id = p.id AND q.source = 'print' AND q.retired_at IS NULL)
     ORDER BY p.id LIMIT ?`,
    [orgId, limit],
  );
  return rows.map((r) => ({
    id: r.id,
    passId: r.pass_id,
    codePassId: r.code_pass_id,
    mode: r.mode,
    keyVersion: r.code_key_version,
  }));
}

/** False for a pass that rolls or carries a guest code: it has no static QuadCode. */
export async function staticQuadEligible(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<boolean> {
  const row = await first<{ x: number }>(
    db,
    `SELECT 1 AS x FROM passes p WHERE p.org_id = ? AND p.id = ?
       AND NOT EXISTS (SELECT 1 FROM pass_rolling r WHERE r.pass_id = p.id)
       AND NOT EXISTS (SELECT 1 FROM pass_quad_codes g WHERE g.pass_id = p.id AND g.source = 'guest')`,
    [orgId, passId],
  );
  return row !== null;
}

/** The pass each print's code was made for, by print id (the code stays with it when the print moves). */
export async function codePassIds(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<Map<string, string>> {
  const rows = await all<{ id: string; code_pass_id: string | null }>(
    db,
    'SELECT id, code_pass_id FROM pass_prints WHERE org_id = ? AND pass_id = ?',
    [orgId, passId],
  );
  return new Map(rows.flatMap((r) => (r.code_pass_id ? [[r.id, r.code_pass_id] as const] : [])));
}

/** Every org id, in order. */
export async function orgIds(db: D1Database): Promise<string[]> {
  const rows = await all<{ id: string }>(db, 'SELECT id FROM orgs ORDER BY id');
  return rows.map((r) => r.id);
}

export interface LivePassQuadRow {
  gen: number;
  salt: number;
  key_version: number;
  ref: string;
  mode: Mode;
}

/** The live static row of a pass with the pass's mode; null when it has none. */
export async function livePassQuadRow(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<LivePassQuadRow | null> {
  return first<LivePassQuadRow>(
    db,
    `SELECT q.gen, q.salt, q.key_version, q.quad_ref AS ref, p.mode FROM pass_quad_codes q
     JOIN passes p ON p.id = q.pass_id AND p.org_id = q.org_id
     WHERE q.org_id = ? AND q.pass_id = ? AND q.source = 'pass' AND q.retired_at IS NULL`,
    [orgId, passId],
  );
}

/** The mode of a written pass; null when the pass is not written yet. */
export async function passModeOf(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<{ mode: Mode } | null> {
  return first<{ mode: Mode }>(db, 'SELECT mode FROM passes WHERE org_id = ? AND id = ?', [
    orgId,
    passId,
  ]);
}
