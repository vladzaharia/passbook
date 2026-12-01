import { rateMonth } from '../../../shared/billing/rate/rate-month.ts';
import type { RateResult } from '../../../shared/billing/rate/types.ts';
import type { PlanId } from '../../../shared/catalog/types.ts';
import { resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgSettings } from '../settings/service.ts';
import { readUsage } from '../usage/read.ts';
import { annualTerm } from './plan-change-input.ts';
import { overlayRateInput } from './rate-overlay.ts';
import { accountRow, activeSubscription, standingPurchases } from './repo-accounts.ts';
import { getVersionRow, loadCatalog } from './repo-catalog.ts';
import { overageRow } from './repo-overage.ts';

const DAY_MS = 86_400_000;

export interface RatedMonth {
  planId: PlanId;
  periodStart: number;
  periodEnd: number;
  result: RateResult;
}

/**
 * The org's month so far, rated on its own plan with the custom cap if it set one (`cap` stands in for the stored one while it is being saved). After an AutoUp move the plan
 * is the new one, so its extras are the whole month's and the `auto_up` line is not overage. Null when the org
 * has no billable subscription to rate.
 */
export async function rateCurrentMonth(
  ctx: ServiceContext,
  orgId: string,
  cap?: { capMinor: number | null },
): Promise<RatedMonth | null> {
  const db = ctx.env.DB;
  const [sub, account, settings] = await Promise.all([
    activeSubscription(db, orgId),
    accountRow(db, orgId),
    overageRow(db, orgId),
  ]);
  if (!sub || account?.billable === 0) return null;
  const version = await getVersionRow(db, sub.catalog_version);
  if (!version) return null;
  const { catalog } = await loadCatalog(db, version);
  const plan = catalog.plans.find((p) => p.id === sub.plan_id);
  if (!plan?.meters) return null;
  const [usage, purchases] = await Promise.all([
    readUsage(ctx, orgId, undefined, 'live'),
    standingPurchases(db, orgId),
  ]);
  const used = (meter: string) => usage.meters.find((m) => m.meter === meter)?.value ?? 0;
  const zone = resolveOrgTimeZone((await getOrgSettings(ctx, orgId))['org.timeZone']);
  const overlayInput = await overlayRateInput(db, orgId, sub);
  const result = rateMonth({
    catalog,
    plan: plan.id,
    interval: 'month',
    ...overlayInput,
    ...(overlayInput.interval === 'year'
      ? { term: annualTerm(sub, { startMs: usage.startMs }, zone) }
      : {}),
    days: Math.max(1, Math.round((usage.endMs - usage.startMs) / DAY_MS)),
    usage: {
      live_passes: used('live_passes'),
      passes_issued: used('passes_issued'),
      emails: used('emails'),
    },
    ...(cap
      ? cap.capMinor !== null
        ? { capMinor: cap.capMinor }
        : {}
      : settings?.cap_minor != null
        ? { capMinor: settings.cap_minor }
        : {}),
    addons: purchases
      .filter((p) => p.status === 'active')
      .map((p) => ({ id: p.addon_id, quantity: p.quantity })),
  });
  return { planId: plan.id, periodStart: usage.startMs, periodEnd: usage.endMs, result };
}
