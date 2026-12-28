import { type Check, orgRevision, rawCheck } from '../../platform/authority-checks.ts';
import { first, type SqlValue } from '../../platform/db.ts';
import { keyHoldsScope, keyLive } from '../../platform/repo-api-key-sql.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import type { JobRow } from './repo-tag-jobs.ts';
import type { CreatorEpoch } from './tag-job-creator.ts';

/**
 * The SQL that finds the creator's live authority. With `orgId` it also ties the rows to the org; the grant check
 * leaves that to `orgRevision` and the actor row, which a raw check cannot name.
 */
function creatorSql(
  epoch: CreatorEpoch,
  now: number,
  orgId?: string,
): { sql: string; params: SqlValue[] } {
  const org = orgId === undefined ? [] : [orgId];
  if (epoch.kind === 'session')
    return {
      sql: `SELECT 1 FROM org_memberships m
       JOIN users u ON u.id = m.user_id AND u.status = 'active' AND u.access_revision = ?
       ${orgId === undefined ? '' : "JOIN orgs o ON o.id = ? AND o.status = 'active' AND o.access_revision = ?"}
       WHERE m.id = ? ${orgId === undefined ? '' : 'AND m.org_id = ?'} AND m.user_id = ? AND m.revoked_at IS NULL`,
      params: [
        epoch.userAccessRevision,
        ...(orgId === undefined ? [] : [orgId, epoch.orgAccessRevision]),
        epoch.membershipId,
        ...org,
        epoch.userId,
      ],
    };
  const live = keyLive('k', now, true);
  const holds = keyHoldsScope('k', epoch.scope);
  return {
    sql: `SELECT 1 FROM api_keys k ${orgId === undefined ? '' : "JOIN orgs o ON o.id = ? AND o.status = 'active' AND o.access_revision = ?"}
     WHERE k.id = ? ${orgId === undefined ? '' : 'AND k.org_id = o.id'} AND ${live.sql} AND ${holds.sql}`,
    params: [
      ...(orgId === undefined ? [] : [orgId, epoch.orgAccessRevision]),
      epoch.keyId,
      ...live.params,
      ...holds.params,
    ],
  };
}

function epochOf(job: JobRow): CreatorEpoch | null {
  try {
    const epoch = JSON.parse(job.creatorEpoch) as CreatorEpoch;
    if (job.compact && (epoch.kind !== 'session' || epoch.userId !== job.createdById)) return null;
    return epoch;
  } catch {
    return null;
  }
}

/** The creator's membership, user, org or key no longer holds what the job was made with. */
export async function creatorLost(db: D1Database, job: JobRow, now: number): Promise<boolean> {
  const epoch = epochOf(job);
  if (!epoch) return true;
  const q = creatorSql(epoch, now, job.orgId);
  return (await first<{ ok: number }>(db, q.sql, q.params)) === null;
}

/** The same test as grant checks: a device's item commits only while the job's creator still holds it (D3). */
export function creatorStands(job: JobRow, now: number): Check[] {
  const epoch = epochOf(job);
  if (!epoch) return [rawCheck('actor', '0')];
  const q = creatorSql(epoch, now);
  return [orgRevision(epoch.orgAccessRevision), rawCheck('actor', `EXISTS(${q.sql})`, q.params)];
}

/** Who asked, for the device: a person by first name only (L12), a key by its name. */
export async function creatorName(ctx: ServiceContext, a: TenantPassWrite): Promise<string> {
  const row =
    a.kind === 'session'
      ? await first<{ name: string | null }>(ctx.env.DB, 'SELECT name FROM users WHERE id = ?', [
          a.userId,
        ])
      : await first<{ name: string | null }>(ctx.env.DB, 'SELECT name FROM api_keys WHERE id = ?', [
          a.keyId,
        ]);
  const name = row?.name ?? '';
  return a.kind === 'session' ? (name.trim().split(/\s+/)[0] ?? '') : name;
}
