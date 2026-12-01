import { Link } from '@tanstack/react-router';
import { OVERAGE_COPY } from '@/shared/copy/billing-overage.ts';
import { formatCount } from '@/web/lib/format.ts';
import { Callout } from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import { pressedLimits, viewOfOrgPlan } from '../plan/limits.ts';
import { useOrgPlan } from '../plan/queries.ts';
import { useOverageCap } from './overage-query.ts';

/**
 * One line on Overview when a plan limit is at 80% or more, or reached; nothing otherwise. The plan
 * itself lives on its own page.
 */
export function PlanNotice({ orgId }: { orgId: string }) {
  return (
    <>
      <OverageNotice orgId={orgId} />
      <LimitNotice orgId={orgId} />
    </>
  );
}

/** At 50% of the overage cap or more, and when new passes are paused at it. */
function OverageNotice({ orgId }: { orgId: string }) {
  const { data } = useOverageCap(orgId);
  if (!data || data.effectiveCapMinor === null || data.percent < 50) return null;
  return (
    <Callout
      tone={data.paused ? 'danger' : 'warning'}
      actionsAside
      className="py-2"
      actions={
        <Link
          to="/admin/o/$orgId/plan"
          params={{ orgId }}
          className="text-sm font-medium text-fg-strong underline underline-offset-2"
        >
          {OVERAGE_COPY.noticeAction}
        </Link>
      }
    >
      <span className="flex items-center gap-2">
        {data.planId ? <PlanIcon id={data.planId} className="size-5 shrink-0" /> : null}
        {data.paused
          ? OVERAGE_COPY.noticePaused
          : OVERAGE_COPY.noticeAt(data.percent, data.effectiveCapMinor)}
      </span>
    </Callout>
  );
}

function LimitNotice({ orgId }: { orgId: string }) {
  const plan = useOrgPlan(orgId);
  const pressed = plan.data ? pressedLimits(viewOfOrgPlan(plan.data)) : [];
  const worst = pressed[0];
  if (!worst || worst.limit === null) return null;
  const more = pressed.length - 1;
  return (
    <Callout
      tone="warning"
      actionsAside
      className="py-2"
      actions={
        <Link
          to="/admin/o/$orgId/plan"
          params={{ orgId }}
          className="text-sm font-medium text-fg-strong underline underline-offset-2"
        >
          Plan
        </Link>
      }
    >
      {worst.label}: {formatCount(worst.used ?? 0)} of {formatCount(worst.limit)}
      {more > 0 ? `, and ${more} more` : ''}
    </Callout>
  );
}
