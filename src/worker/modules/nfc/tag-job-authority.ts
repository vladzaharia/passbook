import { first } from '../../platform/db.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import type { JobRow } from './repo-tag-jobs.ts';

/** What a job keeps of its creator's authority (`creator_epoch`), for CW-S2 to prove again and for the lapse check. */
export type CreatorEpoch =
  | {
      kind: 'session';
      membershipId: string;
      userId: string;
      roles: string[];
      orgAccessRevision: number;
      userAccessRevision: number;
    }
  | { kind: 'api_key'; keyId: string; scope: string; orgAccessRevision: number };

export function creatorEpochOf(a: TenantPassWrite): CreatorEpoch {
  return a.kind === 'session'
    ? {
        kind: 'session',
        membershipId: a.membershipId,
        userId: a.userId,
        roles: [...a.roles],
        orgAccessRevision: a.orgAccessRevision,
        userAccessRevision: a.userAccessRevision ?? 0,
      }
    : { kind: 'api_key', keyId: a.keyId, scope: a.scope, orgAccessRevision: a.orgAccessRevision };
}

/** The audit actor of a job's creator: the user, or the key by its own id. */
export const creatorAuditActor = (a: TenantPassWrite) =>
  a.kind === 'session'
    ? ({ actorType: 'user', actorId: a.userId } as const)
    : ({ actorType: 'api_key', actorId: a.keyId } as const);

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
