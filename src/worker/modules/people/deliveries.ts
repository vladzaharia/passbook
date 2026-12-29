import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { JobOf } from '../../jobs/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { deliveryOrganizations, profileEnabled, recordProfileEvent } from './profile-rollout.ts';
import type { DecisionRequest } from './repo-decision-read.ts';
import {
  commitProjection,
  pendingProjections,
  projectionForRequest,
  projectionTarget,
} from './repo-deliveries.ts';

type Refresh = JobOf<'profile.refresh'>;
export async function notifyProjection(ctx: ServiceContext, row: DecisionRequest) {
  const destination = await projectionForRequest(ctx, row.orgId, row.passId, row.id);
  if (destination)
    await ctx.env.JOBS.send({
      kind: 'profile.refresh',
      orgId: row.orgId,
      passId: row.passId,
      ...destination,
    });
}

export async function refreshProjection(ctx: ServiceContext, job: Refresh) {
  const row = await projectionTarget(ctx, job);
  if (
    !row ||
    (row.acknowledged === row.generation && (row.closed || row.expiresAt > ctx.clock.now()))
  )
    return;
  if (
    !row.closed &&
    row.expiresAt > ctx.clock.now() &&
    !profileEnabled(ctx, 'delivery', 'test', { orgId: job.orgId })
  )
    return;
  const terms = row.termsJson && ProfileSharingPolicySchema.parse(JSON.parse(row.termsJson));
  const apply =
    !!terms &&
    terms.channel === 'staff_view' &&
    terms.purpose === 'day_pass_eligibility' &&
    terms.assurance === 'self' &&
    !terms.outputs.includes('email');
  const changed = await commitProjection(ctx, job, row, apply);
  if (changed && apply && !row.closed && row.expiresAt > ctx.clock.now())
    recordProfileEvent(ctx, 'delivery', 'propagated');
  if (changed)
    ctx.log.info('profile.view_refreshed', {
      orgId: job.orgId,
      available: apply && row.expiresAt > ctx.clock.now(),
    });
}

// The database is the durable queue. A missed publish or a lost task response cannot lose a withdrawal.
export async function recoverProjections(ctx: ServiceContext) {
  for (const item of await pendingProjections(ctx, deliveryOrganizations(ctx)))
    await refreshProjection(ctx, { kind: 'profile.refresh', ...item });
}
