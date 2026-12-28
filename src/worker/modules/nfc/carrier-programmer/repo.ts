import type { Envelope } from '../../../platform/crypto.ts';
import { all, first, run, stmt } from '../../../platform/db.ts';
import { type EnvelopeRaw, envelopeOf } from '../keyset-seal.ts';

export interface Job {
  id: string;
  issuer_ref: string;
  prior_job_id: string | null;
  operator_ref: string;
  target_ref: string;
  keyset_ref: string;
  key_version: number;
  slug: string;
  lot_ref: string;
  station_ref: string;
  revision: number;
  state: 'prepared' | 'quarantined' | 'commissioned';
  receipt_digest: string | null;
  counter: number | null;
  test_stock: 0 | 1;
  attempts: number;
  expires_at: number;
}

export function activeJob(
  db: D1Database,
  id: string,
  station: string,
  operator: string,
  lease: string,
  now: number,
) {
  return first<Job>(
    db,
    `SELECT * FROM carrier_programs WHERE id = ? AND station_ref = ?
    AND operator_ref = ? AND lease_digest = ? AND expires_at > ?
    AND state IN ('prepared', 'quarantined', 'commissioned')`,
    [id, station, operator, lease, now],
  );
}

/** Reserve before emitting any key-bearing commands. A lost response leaves the stock quarantined. */
export function priorJob(db: D1Database, job: Job) {
  return first<Job>(
    db,
    `SELECT * FROM carrier_programs WHERE id = ? AND issuer_ref = ?
    AND target_ref = ? AND lot_ref = ? AND state = 'commissioned' AND key_version < ?`,
    [job.prior_job_id, job.issuer_ref, job.target_ref, job.lot_ref, job.key_version],
  );
}

export async function reserve(db: D1Database, job: Job, now: number, start: boolean) {
  const r = await run(
    db,
    `UPDATE carrier_programs SET state = 'quarantined', revision = revision + 1,
    attempts = attempts + ? WHERE id = ? AND revision = ? AND expires_at > ?
    AND state IN ('prepared', 'quarantined') AND attempts <= ?`,
    [start, job.id, job.revision, now, start ? 5 : 6],
  );
  return r.changes === 1;
}

export async function commission(
  db: D1Database,
  job: Job,
  now: number,
  receipt: string,
  counter: number,
) {
  const r = await run(
    db,
    `UPDATE carrier_programs SET state = 'commissioned', revision = revision + 1,
    receipt_digest = ?, counter = ? WHERE id = ? AND revision = ? AND expires_at > ?
    AND state = 'quarantined'`,
    [receipt, counter, job.id, job.revision, now],
  );
  return r.changes === 1;
}

export type Kind = 'intended' | 'admin' | 'session' | 'meta' | 'verifier' | 'receipt';
type RawSeal = EnvelopeRaw & {
  id: string;
  kind: Kind;
  revision: number;
  expires_at: number | null;
};
export async function sealOf(db: D1Database, id: string, kind: Kind) {
  const row = await first<RawSeal>(db, 'SELECT * FROM carrier_seals WHERE id = ? AND kind = ?', [
    id,
    kind,
  ]);
  return row && { envelope: envelopeOf(row), revision: row.revision, expires: row.expires_at };
}

const fields = (value: Envelope) => [
  value.kekVersion,
  value.iv,
  value.wrappedDek,
  value.ciphertext,
];

export async function addSeal(
  db: D1Database,
  id: string,
  kind: Kind,
  revision: number,
  value: Envelope,
) {
  const r = await run(
    db,
    `INSERT INTO carrier_seals
    (id, kind, revision, kek_version, iv, wrapped_dek, ciphertext) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, kind, revision, ...fields(value)],
  );
  return r.changes === 1;
}

export async function saveSession(db: D1Database, job: Job, value: Envelope, expires: number) {
  const r = await run(
    db,
    `INSERT INTO carrier_seals
    (id, kind, revision, expires_at, kek_version, iv, wrapped_dek, ciphertext)
    VALUES (?, 'session', ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id, kind) DO UPDATE SET revision = excluded.revision, expires_at = excluded.expires_at,
      kek_version = excluded.kek_version, iv = excluded.iv, wrapped_dek = excluded.wrapped_dek,
      ciphertext = excluded.ciphertext WHERE carrier_seals.revision < excluded.revision`,
    [job.id, job.revision + 1, expires, ...fields(value)],
  );
  return r.changes === 1;
}

/** Promote the intended envelope and delete the transient keys in one private transaction. */
export async function promote(
  db: D1Database,
  job: Job,
  admin: Envelope,
  verifier: Envelope,
  receipt: Envelope,
) {
  const insert = (kind: Kind, value: Envelope) =>
    stmt(
      db,
      `INSERT INTO carrier_seals
    (id, kind, revision, kek_version, iv, wrapped_dek, ciphertext)
    SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS
    (SELECT 1 FROM carrier_seals WHERE id = ? AND kind = 'session' AND revision = ?)`,
      [job.id, kind, job.revision, ...fields(value), job.id, job.revision],
    );
  const results = await db.batch([
    insert('admin', admin),
    insert('verifier', verifier),
    insert('receipt', receipt),
    stmt(
      db,
      `DELETE FROM carrier_seals WHERE id = ? AND kind IN ('session', 'intended')
      AND EXISTS (SELECT 1 FROM carrier_seals WHERE id = ? AND kind = 'session' AND revision = ?)`,
      [job.id, job.id, job.revision],
    ),
  ]);
  return (
    results[0]?.meta.changes === 1 &&
    results[1]?.meta.changes === 1 &&
    results[2]?.meta.changes === 1 &&
    results[3]?.meta.changes === 2
  );
}

export const expiredSessions = (db: D1Database, now: number) =>
  run(db, "DELETE FROM carrier_seals WHERE kind = 'session' AND expires_at <= ?", [now]);

export const remaining = (db: D1Database, version: number) =>
  first<{ count: number }>(
    db,
    'SELECT count(*) AS count FROM carrier_seals WHERE kek_version = ?',
    [version],
  );

export const olderSeals = (db: D1Database, current: number) =>
  all<RawSeal>(
    db,
    "SELECT * FROM carrier_seals WHERE kind <> 'session' AND kek_version < ? ORDER BY id, kind LIMIT 32",
    [current],
  );

export const replaceWrap = (db: D1Database, row: RawSeal, value: Envelope) =>
  run(
    db,
    `UPDATE carrier_seals SET kek_version = ?, wrapped_dek = ?
    WHERE id = ? AND kind = ? AND revision = ? AND kek_version = ? AND wrapped_dek = ?`,
    [
      value.kekVersion,
      value.wrappedDek,
      row.id,
      row.kind,
      row.revision,
      row.kek_version,
      envelopeOf(row).wrappedDek,
    ],
  );
