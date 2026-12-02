import type { OrgMembership } from '@/shared/contracts/org-membership.ts';
import { PLAN_FEATURE_KEYS } from '@/shared/contracts/org-plan.ts';
import { PLAN_SLEEVE_COPY as COPY } from '@/shared/copy/plan-sleeve.ts';
import { PLAN_COPY } from '@/shared/copy/plans.ts';
import { InclusionsByArea } from '@/web/billing/inclusions/inclusions.tsx';
import { fromOwn } from '@/web/billing/inclusions/item.ts';
import { includedByKey } from '@/web/billing/inclusions/meter-included.ts';
import { PlanTicket } from '@/web/billing/sleeve/plan-ticket.tsx';
import { Sleeve } from '@/web/billing/sleeve/sleeve.tsx';
import { PageHeader, SkeletonRows } from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { useOrgTimeZone } from '../settings/use-org-time-zone.ts';
import { PlansCard } from './plans-card.tsx';
import { useOrgOwnEntitlements, useOrgPlan, useOrgUsage, useOrgUsageDaily } from './queries.ts';
import { UsageSection } from './usage-section.tsx';

const NO_PLAN = 'No plan on this organization.';

/** The organization's plan: the ticket, this period's use, and what it includes. Switching down is checked against what the org holds. */
export function PlanPage({ orgId, membership }: { orgId: string; membership: OrgMembership }) {
  const query = useOrgPlan(orgId);
  const plan = query.data;
  const loaded = plan !== undefined && plan.label !== null;
  const usage = useOrgUsage(orgId, loaded);
  const daily = useOrgUsageDaily(orgId, 'live_passes', loaded);
  const own = useOrgOwnEntitlements(orgId, loaded);
  const timeZone = useOrgTimeZone(orgId);
  const canSwitch = membership.capabilities.includes('billing:manage');
  const crumbs = [{ label: membership.orgName }, { label: PLAN_COPY.title }];
  const usageOf = usage.isError ? null : usage.data;
  const dailyOf = daily.isError ? null : daily.data;
  if (query.isError || (!query.isPending && !plan)) {
    return (
      <>
        <PageHeader title={PLAN_COPY.title} breadcrumbs={crumbs} />
        <QueryFailed error={query.error} subject="Plan" onRetry={() => query.refetch()} />
      </>
    );
  }
  if (plan && plan.label === null) {
    return (
      <>
        <PageHeader title={PLAN_COPY.title} breadcrumbs={crumbs} />
        <p className="text-sm text-fg-muted">{NO_PLAN}</p>
      </>
    );
  }
  const items =
    plan && own.data
      ? fromOwn(own.data).filter(
          (i) =>
            !(PLAN_FEATURE_KEYS as readonly string[]).includes(i.key) ||
            plan.features.some((f) => f.key === i.key),
        )
      : [];
  return (
    <>
      <PageHeader title={PLAN_COPY.title} breadcrumbs={crumbs} />
      <div className="@container min-w-0">
        <div className="grid min-w-0 items-start gap-x-8 gap-y-8 @min-[70rem]:grid-cols-[46rem_minmax(0,1fr)]">
          <div className="min-w-0 @min-[70rem]:col-start-1">
            <h2 id="plan-sleeve" className="sr-only">
              {COPY.plan}
            </h2>
            <Sleeve labelledBy="plan-sleeve" ticket={<PlanTicket plan={plan} usage={usageOf} />} />
            {canSwitch ? (
              <div className="mt-8">
                <PlansCard orgId={orgId} preset={plan?.preset ?? null} />
              </div>
            ) : null}
          </div>
          <div className="min-w-0 @min-[70rem]:col-start-2 @min-[70rem]:row-span-2 @min-[70rem]:row-start-1">
            {plan ? (
              <UsageSection plan={plan} usage={usageOf} daily={dailyOf} timeZone={timeZone} />
            ) : (
              <SkeletonRows label="Loading usage" rows={4} />
            )}
          </div>
          {plan ? (
            <section
              aria-labelledby="plan-included"
              className="flex min-w-0 flex-col gap-3 @min-[70rem]:col-start-1"
            >
              <h2 id="plan-included" className="text-base font-semibold text-fg-strong">
                {COPY.included}
              </h2>
              {own.isError ? (
                <QueryFailed error={own.error} subject="Inclusions" onRetry={() => own.refetch()} />
              ) : own.data ? (
                <InclusionsByArea
                  items={items}
                  mode="customer"
                  included={includedByKey(plan)}
                  footer={plan.footer}
                />
              ) : (
                <SkeletonRows label="Loading inclusions" />
              )}
            </section>
          ) : null}
        </div>
      </div>
    </>
  );
}
