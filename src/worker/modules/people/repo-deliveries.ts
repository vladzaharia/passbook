import type { JobOf } from '../../jobs/types.ts';
import { jobGrant } from '../../platform/authority.ts';
import { tenantSql } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

type Refresh = JobOf<'profile.refresh'>;
type Destination = Omit<Refresh, 'kind'>;
interface Target {
  generation: number;
  desiredRevision: number;
  acknowledged: number;
  closed: number;
  expiresAt: number;
  termsJson: string | null;
}

export function projectionTarget(ctx: ServiceContext, job: Destination) {
  return first<Target>(
    ctx.env.DB,
    `SELECT head.generation,head.desired_revision AS desiredRevision,
     head.acknowledged,head.closed,head.expires_at AS expiresAt,target.terms_json AS termsJson
    FROM profile_view_outbox head LEFT JOIN profile_projection_candidates target ON target.id=head.id
    WHERE head.org_id=? AND head.mode='test' AND head.pass_id=? AND head.id=? AND head.generation=?`,
    [job.orgId, job.passId, job.decisionId, job.generation],
  );
}

// A late worker may neither acknowledge a newer generation nor republish after removal.
// An approved screen still does a live read and its own named-staff authorization at disclosure.
export async function commitProjection(
  ctx: ServiceContext,
  job: Destination,
  target: Target,
  apply: boolean,
) {
  if (target.generation !== job.generation) return false;
  const now = ctx.clock.now();
  const expire = target.expiresAt <= now && !target.closed;
  const publish = apply && !expire && !target.closed;
  const g = jobGrant(ctx, {
    job: 'profile.refresh',
    purpose: 'org_mode.job.profile.refresh',
    orgId: job.orgId,
    mode: 'test',
    tables: ['profile_view_outbox'],
    target: job.passId,
  });
  g.update('profile_view_outbox', {
    where: {
      id: job.decisionId,
      pass_id: job.passId,
      generation: job.generation,
      acknowledged: target.acknowledged,
      desired_revision: target.desiredRevision,
      closed: target.closed,
      expires_at: target.expiresAt,
    },
    set: {
      acknowledged: job.generation + (expire ? 1 : 0),
      acknowledged_at: now,
      applied_revision: publish ? target.desiredRevision : null,
      ...(expire ? { closed: 1 } : {}),
    },
    ...(expire ? { inc: ['generation'] } : {}),
    when: publish
      ? [
          tenantSql(
            `EXISTS(SELECT 1 FROM profile_projection_candidates ready
      WHERE ready.org_id={org} AND ready.mode={mode} AND ready.pass_id=? AND ready.id=?
      AND ready.generation=? AND ready.desired_revision=? AND ready.expires_at>? AND ready.terms_json=?)`,
            [
              job.passId,
              job.decisionId,
              job.generation,
              target.desiredRevision,
              now,
              target.termsJson,
            ],
          ),
        ]
      : [],
    returning: ['id'],
  });
  const [result] = await g.commit();
  return result?.results?.length === 1;
}

export function pendingProjections(ctx: ServiceContext, orgIds: string[] | null) {
  return all<Destination>(
    ctx.env.DB,
    `SELECT head.org_id AS orgId,head.pass_id AS passId,head.id AS decisionId,head.generation
 FROM profile_view_outbox head JOIN orgs org ON org.id=head.org_id AND org.status='active'
 WHERE head.mode='test' AND (head.acknowledged<head.generation OR (head.closed=0 AND head.expires_at<=?))
   ${orgIds === null ? '' : 'AND (head.closed=1 OR head.expires_at<=? OR head.org_id IN (SELECT value FROM json_each(?)))'}
 ORDER BY head.closed DESC,head.expires_at,head.id LIMIT 24`,
    [ctx.clock.now(), ...(orgIds === null ? [] : [ctx.clock.now(), JSON.stringify(orgIds)])],
  );
}

export function projectionForRequest(
  ctx: ServiceContext,
  orgId: string,
  passId: string,
  requestId: string,
) {
  return first<{ decisionId: string; generation: number }>(
    ctx.env.DB,
    `SELECT o.id AS decisionId,o.generation
   FROM profile_view_outbox o WHERE o.org_id=? AND o.mode='test' AND o.pass_id=? AND o.request_id=?
   AND o.acknowledged<o.generation ORDER BY o.closed DESC,o.expires_at LIMIT 1`,
    [orgId, passId, requestId],
  );
}
export async function projectionStatus(
  ctx: ServiceContext,
  row: { orgId: string; passId: string; id: string; revision: number; state: string },
) {
  if (row.state !== 'approved') return 'inactive' as const;
  const head = await first<{ pending: number; stopped: number }>(
    ctx.env.DB,
    `SELECT
  o.acknowledged<o.generation AS pending,
  (o.closed=1 OR o.expires_at<=? OR candidate.id IS NULL
    OR c.id IS NULL OR c.suppressed!=0 OR d.check_revision>c.revision
    OR (o.acknowledged=o.generation AND o.applied_revision IS NOT o.desired_revision)) AS stopped
  FROM profile_view_outbox o JOIN profile_decisions d ON d.id=o.id
  LEFT JOIN profile_projection_candidates candidate ON candidate.id=o.id
    AND candidate.org_id=o.org_id AND candidate.mode=o.mode AND candidate.pass_id=o.pass_id
  LEFT JOIN profile_checks c ON c.id=o.check_id AND c.org_id=o.org_id AND c.mode=o.mode
  WHERE o.org_id=? AND o.mode='test' AND o.pass_id=? AND o.request_id=? AND d.request_revision=?`,
    [ctx.clock.now(), row.orgId, row.passId, row.id, row.revision],
  );
  if (!head || head.stopped) return 'closed' as const;
  return head.pending ? ('pending' as const) : ('current' as const);
}
