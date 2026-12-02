import { planOf } from '../../../shared/catalog/offers.ts';
import type { PlanId } from '../../../shared/catalog/types.ts';
import { PLAN_LISTED } from '../../../shared/copy/plan-switch.ts';
import { formatDayIn } from '../../../shared/format-date.ts';
import { downgradeNoticeEmail } from '../../email/downgrade-notice.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { loadChangeContext } from './plan-change-input.ts';
import { orgName } from './repo-overage.ts';
import { scheduledSubscription } from './repo-plan-change.ts';
import { managedObjects } from './repo-plan-change-managed.ts';

const LISTED = PLAN_LISTED;

/** The mail for a scheduled downgrade that leaves managed IDs or brands over the new limit; null when it leaves none. */
export async function downgradeNotice(ctx: ServiceContext, orgId: string) {
  const sched = await scheduledSubscription(ctx.env.DB, orgId);
  if (!sched) return null;
  const c = await loadChangeContext(ctx, orgId);
  const target = planOf(c.catalog, sched.plan_id as PlanId);
  const included = Number(c.planValues[sched.plan_id]?.['identity.managed'] ?? 0);
  const { objects, held } = await managedObjects(ctx.env.DB, orgId, LISTED);
  const brands = objects.filter((o) => o.kind === 'brand');
  // Each provider keeps its first `included` IDs; the brands beyond `included - 1` go.
  const goingIds = (['apple', 'google'] as const)
    .filter((k) => held[k] > included)
    .flatMap((k) => objects.filter((o) => o.kind === k).slice(included))
    .map((o) => `${o.brand}: ${o.ref}`);
  const goingBrands = brands
    .slice(0, Math.max(0, brands.length - Math.max(0, included - 1)))
    .map((o) => o.brand);
  const idsMore =
    (['apple', 'google'] as const).reduce((n, k) => n + Math.max(0, held[k] - included), 0) -
    goingIds.length;
  const brandsMore = Math.max(0, held.brands - Math.max(0, included - 1)) - goingBrands.length;
  if (!goingIds.length && !goingBrands.length) return null;
  const org = await orgName(ctx.env.DB, orgId);
  const base = baseUrl(ctx.env);
  return downgradeNoticeEmail({
    base,
    org: org?.name ?? '',
    planId: sched.plan_id,
    planLabel: target?.name ?? sched.plan_id,
    date: formatDayIn(sched.starts_at, c.zone),
    included,
    ids: goingIds,
    idsMore: Math.max(0, idsMore),
    brands: goingBrands,
    brandsMore: Math.max(0, brandsMore),
    link: `${base}/admin/plan`,
  });
}
