import { all, first, run } from '../../platform/db.ts';
import { PROOF_SCAN_COLUMNS, type Raw } from './repo-scan-retention.ts';

/** A seal with the proof and scan it was written for: any of them can be missing, so the proof columns are nullable. */
export type AuditRow = Raw & {
  seq: number;
  sealOrgId: string;
  sealMode: string;
  sealMac: string;
  /** A quarantine row on a scan whose pass is quarantined (or gone). */
  quarantined: number;
  /** A quarantine row nothing explains: the scan's pass is not quarantined. */
  badQuarantine: number;
  /** A pass move after the scan that names its pass. */
  moved: number;
  /** The seal's org is closed and in purge: its scans are gone with it. */
  orgPurged: number;
};

const QUARANTINE_ROW =
  'EXISTS (SELECT 1 FROM scan_quarantine_exclusions q WHERE q.scan_id = z.scan_id)';
const PASS_QUARANTINED = `(s.pass_id IS NULL OR EXISTS (SELECT 1 FROM passes p WHERE p.id = s.pass_id AND p.test_data_quarantined = 1))`;

/** The newest sequence ever allocated: a deleted tail still shows as a gap against it. */
export async function sealSequenceMax(db: D1Database): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    `SELECT max(COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'scan_retention_seals'), 0),
      COALESCE((SELECT max(seq) FROM scan_retention_seals), 0)) AS n`,
  );
  return row?.n ?? 0;
}

/** Seals in (after, upTo] in order, each with its proof and current scan, and what explains a latch or a missing proof. */
export function sealChunk(
  db: D1Database,
  after: number,
  upTo: number,
  limit: number,
): Promise<AuditRow[]> {
  return all<AuditRow>(
    db,
    `SELECT z.seq, z.org_id AS sealOrgId, z.mode AS sealMode, z.proof_mac AS sealMac, ${PROOF_SCAN_COLUMNS},
      (${QUARANTINE_ROW} AND ${PASS_QUARANTINED}) AS quarantined,
      (${QUARANTINE_ROW} AND NOT ${PASS_QUARANTINED}) AS badQuarantine,
      EXISTS (SELECT 1 FROM pass_moves m WHERE m.org_id = z.org_id AND m.mode = z.mode AND s.pass_id IS NOT NULL
        AND m.created_at >= s.at AND (m.old_pass_id = s.pass_id OR m.new_pass_id = s.pass_id)) AS moved,
      EXISTS (SELECT 1 FROM orgs o WHERE o.id = z.org_id AND o.status = 'deleted' AND o.purge_started_at IS NOT NULL) AS orgPurged
     FROM scan_retention_seals z
     LEFT JOIN scan_retention_proofs r ON r.scan_id = z.scan_id
     LEFT JOIN scans s ON s.id = z.scan_id
     WHERE z.seq > ? AND z.seq <= ? ORDER BY z.seq LIMIT ?`,
    [after, upTo, limit],
  );
}

/** One purged sequence with the signed purge that names it. */
export interface PurgeRow {
  seq: number;
  id: string;
  org_id: string;
  mode: 'live' | 'test';
  seqs: string;
  receipt_id: string;
  mac: string;
}

/** The sequences in (after, to] that a purge claims, each with its purge: a point read per sequence. */
export function purgedIn(db: D1Database, after: number, to: number): Promise<PurgeRow[]> {
  return all<PurgeRow>(
    db,
    `SELECT d.seq, p.id, p.org_id, p.mode, p.seqs, p.receipt_id, p.mac
     FROM scan_retention_purged d JOIN scan_retention_purges p ON p.id = d.purge_id
     WHERE d.seq > ? AND d.seq <= ? ORDER BY d.seq`,
    [after, to],
  );
}

/** Proofs with no seal of the same MAC: a proof written outside the grant's batch. */
export async function proofsWithoutSeal(db: D1Database): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    `SELECT count(*) AS n FROM scan_retention_proofs r WHERE NOT EXISTS
      (SELECT 1 FROM scan_retention_seals z WHERE z.scan_id = r.scan_id AND z.proof_mac = r.mac)`,
  );
  return row?.n ?? 0;
}

export async function retentionTotals(
  db: D1Database,
): Promise<{ sealed: number; purged: number; latched: number }> {
  const row = await first<{ sealed: number; purged: number; latched: number }>(
    db,
    `SELECT (SELECT count(*) FROM scan_retention_seals) AS sealed,
      (SELECT count(*) FROM scan_retention_purged) AS purged,
      (SELECT count(*) FROM scan_retention_proofs WHERE excluded = 1 OR invalidated = 1) AS latched`,
  );
  return { sealed: row?.sealed ?? 0, purged: row?.purged ?? 0, latched: row?.latched ?? 0 };
}

export interface CheckpointRow {
  id: string;
  at: number;
  max_seq: number;
  sealed: number;
  purged: number;
  latched: number;
  mac: string;
}

export const latestCheckpoint = (db: D1Database): Promise<CheckpointRow | null> =>
  first<CheckpointRow>(
    db,
    'SELECT * FROM scan_retention_checkpoints ORDER BY at DESC, id DESC LIMIT 1',
  );

/** False when the id already exists: the same pass delivered twice writes one checkpoint. */
export async function insertCheckpoint(db: D1Database, row: CheckpointRow): Promise<boolean> {
  const { changes } = await run(
    db,
    `INSERT INTO scan_retention_checkpoints (id, at, max_seq, sealed, purged, latched, mac) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    [row.id, row.at, row.max_seq, row.sealed, row.purged, row.latched, row.mac],
  );
  return changes > 0;
}
