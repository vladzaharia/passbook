import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';
import { all, batch, first, run, stmt } from '../../platform/db.ts';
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
 * carries that digest, so a rotation that moved first leaves it out.
 */
export function insertQuadRow(
  g: Grant,
  plan: QuadPlan,
  now: number,
  digest?: string,
): GrantedStatement {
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
    digest ? { when: [exists('passes', { id: plan.passId, scan_code: digest })] } : undefined,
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
  plan: QuadPlan,
  digest: string,
  version: number,
  now: number,
): void {
  g.update('pass_quad_codes', {
    set: { retired_at: now },
    where: { pass_id: plan.passId, source: 'pass', retired_at: null },
    when: [exists('passes', { id: plan.passId, scan_code: digest, version })],
  });
  insertQuadRow(g, plan, now, digest);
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

interface QuadRowRaw {
  id: string;
  gen: number;
  salt: number;
  key_version: number;
  expires_at: number | null;
}

const toRow = (r: QuadRowRaw): QuadRow => ({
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

export interface GuestRow extends QuadRow {
  mode: Mode;
}

/** The live guest row of a pass, with the mode its code is keyed under, or null. */
export async function liveGuestRow(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<GuestRow | null> {
  const row = await first<QuadRowRaw & { mode: Mode }>(
    db,
    `SELECT id, mode, gen, salt, key_version, expires_at FROM pass_quad_codes
     WHERE org_id = ? AND pass_id = ? AND source = 'guest' AND retired_at IS NULL`,
    [orgId, passId],
  );
  return row ? { ...toRow(row), mode: row.mode } : null;
}

/**
 * A rotation of a guest code: the live row goes and the planned one takes its place, in one batch. The new
 * row lands only while the old one is the row this call retired, so a rotate that lost the race changes nothing
 * (the live-row index refuses it).
 */
export async function swapGuestRow(
  db: D1Database,
  oldId: string | null,
  plan: QuadPlan,
  now: number,
): Promise<void> {
  const statements = [
    ...(oldId
      ? [
          stmt(
            db,
            'UPDATE pass_quad_codes SET retired_at = ? WHERE id = ? AND retired_at IS NULL',
            [now, oldId],
          ),
        ]
      : []),
    stmt(
      db,
      `INSERT INTO pass_quad_codes
         (id, org_id, mode, source, pass_id, print_id, quad_ref, gen, salt, key_version, expires_at, created_at)
       VALUES (?, ?, ?, 'guest', ?, NULL, ?, ?, ?, ?, ?, ?)`,
      [
        plan.id,
        plan.orgId,
        plan.mode,
        plan.passId,
        plan.ref,
        plan.gen,
        plan.salt,
        plan.keyVersion,
        plan.expiresAt,
        now,
      ],
    ),
  ];
  await batch(db, statements);
}

/** Moves a pass's live guest row to a new end of window. */
export const setGuestExpiry = (db: D1Database, orgId: string, passId: string, expiresAt: number) =>
  run(
    db,
    `UPDATE pass_quad_codes SET expires_at = ?
     WHERE org_id = ? AND pass_id = ? AND source = 'guest' AND retired_at IS NULL`,
    [expiresAt, orgId, passId],
  );

/** Retires up to `limit` guest rows whose window has ended; the reference stays reserved. */
export async function retireExpiredGuestRows(
  db: D1Database,
  now: number,
  limit: number,
): Promise<number> {
  const result = await run(
    db,
    `UPDATE pass_quad_codes SET retired_at = ? WHERE id IN
       (SELECT id FROM pass_quad_codes
         WHERE source = 'guest' AND retired_at IS NULL AND expires_at <= ? LIMIT ?)`,
    [now, now, limit],
  );
  return result.changes;
}

/** The pass a typed guest code opens: live, unexpired, source guest. Anything else is null, indistinguishably. */
export async function livePassOfGuestRefs(
  db: D1Database,
  orgId: string,
  mode: Mode,
  refs: string[],
  now: number,
): Promise<string | null> {
  if (refs.length === 0) return null;
  const marks = refs.map(() => '?').join(', ');
  const row = await first<{ pass_id: string }>(
    db,
    `SELECT pass_id FROM pass_quad_codes
     WHERE org_id = ? AND mode = ? AND quad_ref IN (${marks})
       AND source = 'guest' AND retired_at IS NULL AND expires_at > ?`,
    [orgId, mode, ...refs, now],
  );
  return row?.pass_id ?? null;
}
