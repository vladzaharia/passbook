import type { Mode } from '../../../shared/contracts/common.ts';
import { all, first, run, stmt } from '../../platform/db.ts';
import { PROOF_SCAN_COLUMNS, type Raw } from './repo-scan-retention.ts';

/** A seal with the proof and scan it was written for: any of them can be missing, so the proof columns are nullable. */
export type AuditRow = Raw & {
  seq: number;
  sealScanId: string;
  sealOrgId: string;
  sealMode: string;
  sealMac: string;
  occupancyInvalidated: number | null;
  /** A quarantine row the quarantine triggers explain: the proof is excluded with it, the pass is quarantined or gone, and no retained gate counts the scan. */
  quarantined: number;
  /** A quarantine row nothing explains. */
  badQuarantine: number;
  /** A retained gate row: the door counts read this proof, so no latch or quarantine on it is explained. */
  retained: number;
  /** A pass move after the scan that names its pass. */
  moved: number;
  /** The sequence is one a purge already took: a reused sequence. */
  replayed: number;
};

const QUARANTINE_ROW =
  'EXISTS (SELECT 1 FROM scan_quarantine_exclusions q WHERE q.scan_id = z.scan_id)';
const RETAINED = 'EXISTS (SELECT 1 FROM scan_retained_gates g WHERE g.scan_id = z.scan_id)';
// The quarantine triggers write the row and latch `excluded` together, and a quarantined scan takes no new proof.
const QUARANTINE_EXPLAINED = `COALESCE(r.excluded = 1 AND NOT ${RETAINED} AND (s.pass_id IS NULL
  OR EXISTS (SELECT 1 FROM passes p WHERE p.id = s.pass_id AND p.test_data_quarantined = 1)), 0)`;

const SEAL_MAX = `max(COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'scan_retention_seals'), 0),
  COALESCE((SELECT max(seq) FROM scan_retention_seals), 0))`;

/** The newest sequence ever allocated: a deleted tail still shows as a gap against it. */
export async function sealSequenceMax(db: D1Database): Promise<number> {
  return (await runMarks(db)).maxSeq;
}

/** The sequence and purge high-water marks, read together when a run starts. */
export async function runMarks(db: D1Database): Promise<{ maxSeq: number; purgeN: number }> {
  const row = await first<{ maxSeq: number; purgeN: number }>(
    db,
    `SELECT ${SEAL_MAX} AS maxSeq, COALESCE((SELECT max(n) FROM scan_retention_purges), 0) AS purgeN`,
  );
  return row ?? { maxSeq: 0, purgeN: 0 };
}

const sealChunkSql = `SELECT z.seq, z.scan_id AS sealScanId, z.org_id AS sealOrgId, z.mode AS sealMode, z.proof_mac AS sealMac, ${PROOF_SCAN_COLUMNS},
      r.occupancy_invalidated AS occupancyInvalidated,
      (${QUARANTINE_ROW} AND ${QUARANTINE_EXPLAINED}) AS quarantined,
      (${QUARANTINE_ROW} AND NOT ${QUARANTINE_EXPLAINED}) AS badQuarantine,
      ${RETAINED} AS retained,
      EXISTS (SELECT 1 FROM pass_moves m WHERE m.org_id = z.org_id AND m.mode = z.mode AND s.pass_id IS NOT NULL
        AND m.created_at >= s.at AND (m.old_pass_id = s.pass_id OR m.new_pass_id = s.pass_id)) AS moved,
      EXISTS (SELECT 1 FROM scan_retention_purged d WHERE d.seq = z.seq) AS replayed
     FROM scan_retention_seals z
     LEFT JOIN scan_retention_proofs r ON r.scan_id = z.scan_id
     LEFT JOIN scans s ON s.id = z.scan_id
     WHERE z.seq > ? AND z.seq <= ? ORDER BY z.seq LIMIT ?`;

/** A purged row of a purge newer than the run's base: it stands in for its seal in the walk's sum. */
export interface PurgedHash {
  seq: number;
  n: number;
  h: string;
}

/**
 * Seals in (after, upTo] in order, up to `limit`, each with its proof and current scan and what explains a latch
 * or a missing proof; and, read in the same transaction over the same range, the rows purges after `baseN` took.
 */
export async function sealChunk(
  db: D1Database,
  after: number,
  upTo: number,
  limit: number,
  baseN: number,
): Promise<{ rows: AuditRow[]; purged: PurgedHash[] }> {
  const end = `COALESCE((SELECT seq FROM scan_retention_seals WHERE seq > ? AND seq <= ? ORDER BY seq
    LIMIT 1 OFFSET ?), ?)`;
  const [rows, purged] = await db.batch<AuditRow & PurgedHash>([
    stmt(db, sealChunkSql, [after, upTo, limit]),
    stmt(
      db,
      `SELECT seq, n, h FROM scan_retention_purged WHERE seq > ? AND seq <= ${end} AND n > ? ORDER BY seq`,
      [after, after, upTo, limit - 1, upTo, baseN],
    ),
  ]);
  return {
    rows: (rows?.results ?? []) as AuditRow[],
    purged: (purged?.results ?? []) as PurgedHash[],
  };
}

/** One consistent read of the totals a run compares with its last checkpoint. */
export interface RetentionSnapshot {
  maxSeq: number;
  purgeN: number;
  /** Live seals at or below the last checkpoint's `max_seq`, and at or below the run's `upTo`. */
  below: number;
  within: number;
  checkpoints: number;
  /** Proofs with no seal of the same MAC: a proof written outside the grant's batch. */
  orphans: number;
}

export async function retentionSnapshot(
  db: D1Database,
  prevMax: number,
  upTo: number,
): Promise<RetentionSnapshot> {
  const row = await first<RetentionSnapshot>(
    db,
    `SELECT ${SEAL_MAX} AS maxSeq,
      COALESCE((SELECT max(n) FROM scan_retention_purges), 0) AS purgeN,
      (SELECT count(*) FROM scan_retention_seals WHERE seq <= ?) AS below,
      (SELECT count(*) FROM scan_retention_seals WHERE seq <= ?) AS within,
      (SELECT count(*) FROM scan_retention_checkpoints) AS checkpoints,
      (SELECT count(*) FROM scan_retention_proofs r WHERE NOT EXISTS
        (SELECT 1 FROM scan_retention_seals z WHERE z.scan_id = r.scan_id AND z.proof_mac = r.mac)) AS orphans`,
    [prevMax, upTo],
  );
  return row ?? { maxSeq: 0, purgeN: 0, below: 0, within: 0, checkpoints: 0, orphans: 0 };
}

export interface PurgeRow {
  n: number;
  id: string;
  org_id: string;
  mode: Mode;
  cutoff: number;
  seqs: string;
  receipt_id: string;
  mac: string;
  /** Purged rows under this `n`, and those of them that are not one of its `seqs` or name another purge id. */
  rows: number;
  strays: number;
}

/** Purges numbered in (after, upTo], up to `limit`: a run reads each purge once. */
export const purgesIn = (
  db: D1Database,
  after: number,
  upTo: number,
  limit: number,
): Promise<PurgeRow[]> =>
  all<PurgeRow>(
    db,
    `SELECT p.n, p.id, p.org_id, p.mode, p.cutoff, p.seqs, p.receipt_id, p.mac,
       (SELECT count(*) FROM scan_retention_purged d WHERE d.n = p.n) AS rows,
       (SELECT count(*) FROM scan_retention_purged d WHERE d.n = p.n AND (d.purge_id <> p.id
         OR d.seq NOT IN (SELECT value FROM json_each(p.seqs)))) AS strays
     FROM scan_retention_purges p WHERE p.n > ? AND p.n <= ? ORDER BY p.n LIMIT ?`,
    [after, upTo, limit],
  );

export interface CheckpointRow {
  id: string;
  at: number;
  max_seq: number;
  purge_n: number;
  sealed: number;
  prior: number;
  orphans: number;
  findings: number;
  digest: string;
  flagged: string;
  mac: string;
}

/**
 * Checkpoints newest first (most rows before them), none dated after `now`, past the sequence or counting more
 * rows than exist, and after `from` in that order. The caller pages until one's signature holds, so unsigned rows
 * only delay it.
 */
export const checkpointCandidates = (
  db: D1Database,
  now: number,
  from: CheckpointRow | null,
  limit: number,
): Promise<CheckpointRow[]> =>
  all<CheckpointRow>(
    db,
    `SELECT * FROM scan_retention_checkpoints WHERE at <= ? AND max_seq <= ${SEAL_MAX}
       AND prior < (SELECT count(*) FROM scan_retention_checkpoints)
       ${from ? 'AND (prior, max_seq, at, id) < (?, ?, ?, ?)' : ''}
     ORDER BY prior DESC, max_seq DESC, at DESC, id DESC LIMIT ?`,
    [now, ...(from ? [from.prior, from.max_seq, from.at, from.id] : []), limit],
  );

/** The tables, indexes and triggers named for a retention table or on one, as SQLite holds them. */
export const retentionSchema = (
  db: D1Database,
): Promise<{ type: string; name: string; sql: string | null }[]> =>
  all<{ type: string; name: string; sql: string | null }>(
    db,
    `SELECT type, name, sql FROM sqlite_master WHERE type IN ('table', 'index', 'trigger')
       AND (name LIKE 'scan_retention%' OR tbl_name LIKE 'scan_retention%') ORDER BY name`,
  );

/** One checkpoint row by id, signed or not. */
export const checkpointById = (db: D1Database, id: string): Promise<CheckpointRow | null> =>
  first<CheckpointRow>(db, 'SELECT * FROM scan_retention_checkpoints WHERE id = ?', [id]);

/** Checkpoint rows of any kind: none means none was ever written (the table refuses deletes). */
export const checkpointCount = async (db: D1Database): Promise<number> =>
  (await first<{ n: number }>(db, 'SELECT count(*) AS n FROM scan_retention_checkpoints'))?.n ?? 0;

/** The scan id of the oldest live seal. */
export const oldestSealScanId = async (db: D1Database): Promise<string | null> =>
  (
    await first<{ scan_id: string }>(
      db,
      'SELECT scan_id FROM scan_retention_seals ORDER BY seq LIMIT 1',
    )
  )?.scan_id ?? null;

/** False when the id already exists: the same pass delivered twice writes one checkpoint. */
export async function insertCheckpoint(db: D1Database, row: CheckpointRow): Promise<boolean> {
  const { changes } = await run(
    db,
    `INSERT INTO scan_retention_checkpoints
       (id, at, max_seq, purge_n, sealed, prior, orphans, findings, digest, flagged, mac)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM scan_retention_checkpoints WHERE id = ?)`,
    [
      row.id,
      row.at,
      row.max_seq,
      row.purge_n,
      row.sealed,
      row.prior,
      row.orphans,
      row.findings,
      row.digest,
      row.flagged,
      row.mac,
      row.id,
    ],
  );
  return changes > 0;
}
