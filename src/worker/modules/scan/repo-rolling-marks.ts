import type { RollingChannel } from '../../../shared/rolling-code.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { type Check, exactlyOne } from '../../platform/authority-checks.ts';
import type { GrantCond } from '../../platform/authority-cond.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { first } from '../../platform/db.ts';

function bytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return Uint8Array.from(value as number[]);
}

/** A sealed seed row and the mark of one channel. Server-side only: never put it in a response. */
export interface RollingRow {
  passId: string;
  orgId: string;
  handleRef: string;
  envelope: Envelope;
  keyVersion: number;
  intervalS: number;
  /** The channel's step high-water mark; null when no read of the channel was ever verified. */
  mark: number | null;
}

export interface RollingRaw {
  pass_id: string;
  handle_ref: string;
  kek_version: number;
  iv: unknown;
  wrapped_dek: unknown;
  ciphertext: unknown;
  key_version: number;
  interval_s: number;
  mark: number | null;
}

/**
 * The seed row for any of `refs` (the handle's `handle_ref` under each live master version) in this org and mode,
 * with the channel's mark, if the pass is live. `refs` is a bounded list: one per ring version.
 */
export function rollingRowStmt(
  db: D1Database,
  orgId: string,
  mode: string,
  refs: readonly string[],
  channel: RollingChannel,
): D1PreparedStatement {
  const marks = refs.map(() => '?').join(', ');
  return db
    .prepare(
      `SELECT r.pass_id, r.handle_ref, r.kek_version, r.iv, r.wrapped_dek, r.ciphertext, r.key_version, r.interval_s, m.step AS mark
       FROM pass_rolling r
       JOIN passes p ON p.id = r.pass_id AND p.org_id = r.org_id AND p.mode = r.mode
       LEFT JOIN pass_rolling_marks m ON m.pass_id = r.pass_id AND m.channel = ?
       WHERE r.org_id = ? AND r.mode = ? AND r.handle_ref IN (${marks})
         AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
       LIMIT 1`,
    )
    .bind(channel, orgId, mode, ...refs);
}

export const rowOf = (r: RollingRaw, orgId: string): RollingRow => ({
  passId: r.pass_id,
  orgId,
  handleRef: r.handle_ref,
  envelope: {
    kekVersion: r.kek_version,
    iv: bytes(r.iv),
    wrappedDek: bytes(r.wrapped_dek),
    ciphertext: bytes(r.ciphertext),
  },
  keyVersion: r.key_version,
  intervalS: r.interval_s,
  mark: r.mark,
});

export function rollingRowOf(result: D1Result | undefined, orgId: string): RollingRow | null {
  const r = (result?.results as RollingRaw[] | undefined)?.[0];
  return r ? rowOf(r, orgId) : null;
}

/** The sealed rows of live passes among `passIds` (no marks): the roster derives each handle from its own. */
export async function rollingRowsOf(
  db: D1Database,
  orgId: string,
  mode: string,
  passIds: readonly string[],
): Promise<RollingRow[]> {
  const result = await db
    .prepare(
      `SELECT r.pass_id, r.handle_ref, r.kek_version, r.iv, r.wrapped_dek, r.ciphertext, r.key_version, r.interval_s, NULL AS mark
       FROM pass_rolling r
       WHERE r.org_id = ? AND r.mode = ? AND r.pass_id IN (SELECT value FROM json_each(?))`,
    )
    .bind(orgId, mode, JSON.stringify(passIds))
    .all();
  return (result.results as unknown as RollingRaw[]).map((r) => rowOf(r, orgId));
}

/** Rolling is on for the pass: it has a sealed seed. Its static scan code is then refused at the door. */
export async function passRollingOn(
  db: D1Database,
  orgId: string,
  mode: string,
  passId: string,
): Promise<boolean> {
  const row = await first<{ one: number }>(
    db,
    'SELECT 1 AS one FROM pass_rolling WHERE org_id = ? AND mode = ? AND pass_id = ? LIMIT 1',
    [orgId, mode, passId],
  );
  return row !== null;
}

export async function readRollingRow(
  db: D1Database,
  orgId: string,
  mode: string,
  refs: readonly string[],
  channel: RollingChannel,
): Promise<RollingRow | null> {
  const stmt = rollingRowStmt(db, orgId, mode, refs, channel);
  const result = await stmt.all();
  return rollingRowOf(result, orgId);
}

/** The seed the read verified is still the pass's seed (a rotation or re-seed changes `handle_ref`). */
export const rollingSeedCheck = (passId: string, handleRef: string): Check =>
  exactlyOne('pass_rolling', { pass_id: passId, handle_ref: handleRef }, undefined, 'stale');

/** A credential use needs a step above the mark: refuses the batch if the mark reached `step` since the read. */
export const rollingStepCheck = (passId: string, channel: RollingChannel, step: number): Check => ({
  reason: 'stale',
  ok: (b) =>
    `NOT EXISTS (SELECT 1 FROM pass_rolling_marks rm WHERE rm.pass_id = ${b.bind(passId)} AND rm.channel = ${b.bind(channel)} AND rm.step >= ${b.bind(step)})`,
});

/**
 * Raises the mark to `step` in one conditional statement (D12): it inserts, or updates only while `step` is
 * above the stored one. Needs `rollingSeedCheck` in the grant, which fences it on the seed that was verified.
 */
export function raiseMark(
  g: Grant,
  passId: string,
  channel: RollingChannel,
  step: number,
  when?: GrantCond[],
): GrantedStatement {
  return g.insertJoined('pass_rolling_marks', {
    parents: { pass_id: passId },
    columns: ['channel', 'step'],
    values: [channel, step],
    raise: { key: ['channel'], update: ['step'], raise: 'step' },
    ...(when === undefined ? {} : { when }),
  });
}

/** A pass's marks as stored, for tests and the notes of a sync. */
export async function readMark(
  db: D1Database,
  passId: string,
  channel: RollingChannel,
): Promise<number | null> {
  const row = await first<{ step: number }>(
    db,
    'SELECT step FROM pass_rolling_marks WHERE pass_id = ? AND channel = ?',
    [passId, channel],
  );
  return row ? row.step : null;
}
