import type { OrgPlanDto } from '../../../shared/contracts/org-plan.ts';
import { resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { localDate } from '../usage/periods.ts';
import { activeSubscription } from './repo-accounts.ts';
import { getVersionRow, loadCatalog } from './repo-catalog.ts';

/**
 * The org's active subscription with the price and meter terms of the catalog version it was sold on, never
 * the latest. Null when the org has no active subscription; price and meters are null for a plan the version
 * does not price or bill.
 */
export async function subscriptionTerms(
  ctx: ServiceContext,
  orgId: string,
): Promise<OrgPlanDto['subscription']> {
  const db = ctx.env.DB;
  const [sub, settings] = await Promise.all([
    activeSubscription(db, orgId),
    getOrgSettings(ctx, orgId),
  ]);
  if (!sub) return null;
  const { y, m, d } = localDate(sub.starts_at, resolveOrgTimeZone(settings['org.timeZone']));
  const row = await getVersionRow(db, sub.catalog_version);
  const plan = row
    ? (await loadCatalog(db, row)).catalog.plans.find((p) => p.id === sub.plan_id)
    : undefined;
  return {
    planId: sub.plan_id,
    interval: sub.interval,
    catalogVersion: sub.catalog_version,
    startsOn: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    priceMinor: (sub.interval === 'year' ? plan?.annualMinor : plan?.monthlyMinor) ?? null,
    meters: plan?.meters ?? null,
  };
}
