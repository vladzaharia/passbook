import type { OrgMembership } from '@/shared/contracts/org-membership.ts';
import { PLAN_COPY } from '@/shared/copy/plans.ts';
import { EntitlementKeySchema, presetValues } from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements/labels.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { IncludedFromView } from '@/web/ui/included-from.tsx';
import { Card, CardBody, CardHeader, PageHeader, SkeletonRows } from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { planIcon } from '../orgs/features/plan-icons.ts';
import { viewOfOrgPlan } from './limits.ts';
import { FeatureChecklist, FooterRow, LimitList } from './plan-parts.tsx';
import { useOrgPlan } from './queries.ts';

const PLAN_ORDER = ['starter', 'standard', 'business', 'premium'] as const;

/** The first plan that includes the feature, or none when the key is unknown. */
function firstPlanWith(feature: string | undefined) {
  const key = EntitlementKeySchema.safeParse(feature);
  if (!key.success) return null;
  const id = PLAN_ORDER.find((p) => {
    const v = presetValues(p)[key.data];
    return Array.isArray(v) ? v.length > 0 : v !== 0 && v !== '' && v !== undefined;
  });
  return id ? { id, name: PRESET_LABEL[id] } : null;
}

const NO_PLAN = 'No plan on this organization.';

/** The organization's plan: its limits with use and the features it can use. Read only; PassBook changes it. */
export function PlanPage({ orgId, membership }: { orgId: string; membership: OrgMembership }) {
  const query = useOrgPlan(orgId);
  const plan = query.data;
  const Icon = plan?.preset ? planIcon(plan.preset) : null;
  const gatedError = isApiError(query.error) && query.error.code === 'FEATURE_NOT_INCLUDED' ? query.error : null;
  const gated = firstPlanWith(gatedError?.feature);
  const view = plan ? viewOfOrgPlan(plan) : null;
  return (
    <>
      <PageHeader
        title={PLAN_COPY.title}
        breadcrumbs={[{ label: membership.orgName }, { label: PLAN_COPY.title }]}
      />
      {query.isPending ? (
        <SkeletonRows label="Loading plan" />
      ) : gated ? (
        <IncludedFromView
          plan={gated}
          line={`${ENTITLEMENT_LABEL[EntitlementKeySchema.parse(gatedError?.feature)]} is not on this plan.`}
          canManage={false}
          planHref={`/admin/o/${orgId}/plan`}
        />
      ) : query.isError || !plan || !view ? (
        <QueryFailed error={query.error} subject="Plan" onRetry={() => query.refetch()} />
      ) : plan.label === null ? (
        <p className="text-sm text-fg-muted">{NO_PLAN}</p>
      ) : (
        <div className="flex min-w-0 flex-col gap-6">
          <h2 className="flex items-center gap-3 text-xl font-semibold text-fg-strong">
            {Icon ? (
              <span
                aria-hidden
                className="inline-flex size-10 items-center justify-center rounded-lg border border-border bg-surface-sunken text-accent-fg"
              >
                <Icon className="size-5" />
              </span>
            ) : null}
            {plan.label}
          </h2>
          <Card role="region" aria-labelledby="plan-limits">
            <CardHeader title={<span id="plan-limits">{PLAN_COPY.limits}</span>} />
            <CardBody>
              <LimitList rows={view.limits} />
            </CardBody>
          </Card>
          <Card role="region" aria-labelledby="plan-features">
            <CardHeader title={<span id="plan-features">{PLAN_COPY.features}</span>} />
            <CardBody className="flex flex-col gap-5">
              <FeatureChecklist items={view.features} />
              <FooterRow level={view.footer} />
            </CardBody>
          </Card>
        </div>
      )}
    </>
  );
}
