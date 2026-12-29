import { first, run } from '../../../platform/db.ts';
import type { Job } from './repo.ts';

export interface StationEvidence {
  jobId: string;
  issuer: string;
  lot: string;
  station: string;
  operator: string;
  readerModel: string;
  firmware: string;
  host: string;
  driver: string;
  settingsDigest: string;
  receiptDigest: string | null;
  proofDigest: string;
  result: 'passed' | 'blocked';
  recordedAt: number;
}

export function stationEvidence(db: D1Database, jobId: string) {
  return first<StationEvidence>(
    db,
    `SELECT job_id AS jobId,issuer_ref AS issuer,lot_ref AS lot,
    station_ref AS station,operator_ref AS operator,reader_model AS readerModel,firmware,host,driver,
    settings_digest AS settingsDigest,receipt_digest AS receiptDigest,proof_digest AS proofDigest,
    result,recorded_at AS recordedAt FROM carrier_station_evidence WHERE job_id=?`,
    [jobId],
  );
}

export async function recordStation(db: D1Database, job: Job, evidence: StationEvidence) {
  const result = await run(
    db,
    `INSERT INTO carrier_station_evidence(
    id,job_id,issuer_ref,lot_ref,station_ref,operator_ref,reader_model,firmware,host,driver,
    settings_digest,receipt_digest,proof_digest,source,result,recorded_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'simulation',?,?) ON CONFLICT(job_id) DO NOTHING`,
    [
      job.id,
      evidence.jobId,
      evidence.issuer,
      evidence.lot,
      evidence.station,
      evidence.operator,
      evidence.readerModel,
      evidence.firmware,
      evidence.host,
      evidence.driver,
      evidence.settingsDigest,
      evidence.receiptDigest,
      evidence.proofDigest,
      evidence.result,
      evidence.recordedAt,
    ],
  );
  return result.changes === 1;
}

export function modelBlocked(db: D1Database, issuer: string, model: string) {
  return first<{ blocked: number }>(
    db,
    `SELECT 1 AS blocked FROM carrier_station_evidence
    WHERE issuer_ref=? AND reader_model=? AND result='blocked' LIMIT 1`,
    [issuer, model],
  );
}

/** Program expiry never deletes a receipt or an intended key. A lapsed hold remains recoverable only by an issuer. */
export async function closeExpiredPrograms(db: D1Database, issuer: string, now: number) {
  const changed = await run(
    db,
    `UPDATE carrier_programs SET state='revoked',revision=revision+1 WHERE issuer_ref=?
    AND state IN ('prepared','quarantined') AND expires_at<=?`,
    [issuer, now],
  );
  return changed.changes;
}
