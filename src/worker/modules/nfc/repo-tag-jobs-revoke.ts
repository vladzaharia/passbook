import type { SqlValue } from '../../platform/db.ts';
import { all, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import type { JobRow } from './repo-tag-jobs.ts';

type Db = D1Database;
export type RevokedJob = Pick<JobRow, 'id' | 'orgId' | 'mode' | 'scannerId' | 'kind' | 'state'>;

/** The live jobs of the unrevoked devices a staff member's link holds. */
export async function liveJobsOfStaffLink(db: Db, userId: string): Promise<RevokedJob[]> {
  const rows = await all<{
    id: string;
    org_id: string;
    mode: RevokedJob['mode'];
    scanner_id: string;
    kind: RevokedJob['kind'];
    state: RevokedJob['state'];
  }>(
    db,
    `SELECT j.id, j.org_id, j.mode, j.scanner_id, j.kind, j.state FROM nfc_tag_jobs j
     WHERE j.state IN ('pending', 'active')
       AND j.scanner_id IN (SELECT d.scanner_id FROM scanning_devices d JOIN scanners s ON s.id = d.scanner_id
         WHERE d.staff_user_id = ? AND s.revoked_at IS NULL)`,
    [userId],
  );
  return rows.map((r) => ({
    id: r.id,
    orgId: r.org_id,
    mode: r.mode,
    scannerId: r.scanner_id,
    kind: r.kind,
    state: r.state,
  }));
}

/**
 * D15 for a raw batch that revokes devices outside a grant: each job's audit row (system actor) and its end, both
 * pinned to the state that was read, so a job that moved meanwhile gets neither.
 */
export function rawJobCancels(
  db: Db,
  ctx: ServiceContext,
  jobs: readonly RevokedJob[],
  reason: string,
  now: number,
): D1PreparedStatement[] {
  const live = 'EXISTS (SELECT 1 FROM nfc_tag_jobs WHERE id = ? AND state = ?)';
  return jobs.flatMap((job) => {
    const pin: SqlValue[] = [job.id, job.state];
    return [
      auditStmtWhere(
        db,
        ctx,
        {
          orgId: job.orgId,
          actorType: 'system',
          actorId: null,
          action: 'tag.job.cancelled',
          targetType: 'tag_job',
          targetId: job.id,
          detail: { jobId: job.id, scannerId: job.scannerId, kind: job.kind, reason },
        },
        live,
        pin,
      ),
      stmt(
        db,
        `UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'system', error_code = ?
         WHERE id = ? AND state = ?`,
        [now, reason, ...pin],
      ),
    ];
  });
}
