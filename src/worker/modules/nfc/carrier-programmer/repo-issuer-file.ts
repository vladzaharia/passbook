import { run } from '../../../platform/db.ts';

export async function beginTrial(
  db: D1Database,
  job: string,
  issuer: string,
  recordId: string,
  imageDigest: string,
  now: number,
) {
  const row = await run(
    db,
    `INSERT INTO carrier_issuer_file_trials(job_id,issuer_ref,record_id,image_digest,source,state,started_at)
    VALUES(?,?,?,?,'simulation','pending',?) ON CONFLICT(job_id) DO NOTHING`,
    [job, issuer, recordId, imageDigest, now],
  );
  return row.changes === 1;
}

export async function finishTrial(
  db: D1Database,
  job: string,
  issuer: string,
  now: number,
  counter: number | null,
) {
  const row = await run(
    db,
    `UPDATE carrier_issuer_file_trials SET state=?,counter=?,ended_at=?
    WHERE job_id=? AND issuer_ref=? AND state='pending'`,
    [counter === null ? 'blocked' : 'verified', counter, now, job, issuer],
  );
  return row.changes === 1;
}
