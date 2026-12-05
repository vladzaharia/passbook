import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import type { JobRow } from './repo-tag-jobs.ts';
import type { CreatorEpoch } from './tag-job-creator.ts';

/** The creator's membership, user, org or key no longer holds what the job was made with. */
export async function creatorLost(db: D1Database, job: JobRow): Promise<boolean> {
  let epoch: CreatorEpoch;
  try {
    epoch = JSON.parse(job.creatorEpoch) as CreatorEpoch;
  } catch {
    return true;
  }
  if (epoch.kind === 'session') {
    const row = await first<{ ok: number }>(
      db,
      `SELECT 1 AS ok FROM org_memberships m
       JOIN users u ON u.id = m.user_id AND u.status = 'active' AND u.access_revision = ?
       JOIN orgs o ON o.id = m.org_id AND o.status = 'active' AND o.access_revision = ?
       WHERE m.id = ? AND m.org_id = ? AND m.user_id = ? AND m.revoked_at IS NULL`,
      [
        epoch.userAccessRevision,
        epoch.orgAccessRevision,
        epoch.membershipId,
        job.orgId,
        epoch.userId,
      ],
    );
    return row === null;
  }
  const row = await first<{ ok: number }>(
    db,
    `SELECT 1 AS ok FROM api_keys k JOIN orgs o ON o.id = ? AND o.status = 'active' AND o.access_revision = ?
     WHERE k.id = ? AND k.org_id = o.id AND k.revoked_at IS NULL`,
    [job.orgId, epoch.orgAccessRevision, epoch.keyId],
  );
  return row === null;
}

export async function creatorName(ctx: ServiceContext, a: TenantPassWrite): Promise<string> {
  const row =
    a.kind === 'session'
      ? await first<{ name: string | null }>(ctx.env.DB, 'SELECT name FROM users WHERE id = ?', [
          a.userId,
        ])
      : await first<{ name: string | null }>(ctx.env.DB, 'SELECT name FROM api_keys WHERE id = ?', [
          a.keyId,
        ]);
  return row?.name ?? '';
}
