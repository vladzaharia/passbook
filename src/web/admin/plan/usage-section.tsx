import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import type { Usage, UsageDaily } from '@/shared/contracts/usage.ts';
import { PLAN_SLEEVE_COPY as COPY } from '@/shared/copy/plan-sleeve.ts';
import { meterState } from '@/web/billing/sleeve/meter-state.ts';
import { planTicketModel } from '@/web/billing/sleeve/plan-ticket-model.ts';
import { PunchMeter } from '@/web/billing/sleeve/punch-meter.tsx';
import { formatMonthYear, formatShortDateIn } from '@/web/lib/format.ts';
import { SkeletonRows } from '@/web/ui/index.ts';
import { viewOfOrgPlan } from './limits.ts';
import { UsageChart } from './usage-chart.tsx';

const SOFT = ['pass_updates', 'scans', 'api_calls', 'webhook_deliveries'] as const;

export interface UsageSectionProps {
  plan: OrgPlanDto;
  /** Undefined while it loads; null when it cannot be read. */
  usage: Usage | null | undefined;
  daily: UsageDaily | null | undefined;
  timeZone: string;
  headingId?: string;
}

const usedOf = (usage: Usage, meter: string) =>
  usage.meters.find((m) => m.meter === meter)?.value ?? 0;

/** This period's use: billed meters with the extras so far, live passes by day, soft meters, limits. Presentational. */
export function UsageSection({
  plan,
  usage,
  daily,
  timeZone,
  headingId = 'plan-usage',
}: UsageSectionProps) {
  const rows = planTicketModel(plan, usage).rows;
  const billed = new Set<string>(rows.map((r) => r.id));
  const live = rows.find((r) => r.id === 'live_passes');
  const view = viewOfOrgPlan(plan);
  const periodCaps = view.meters.filter((_, i) => {
    const meter = plan.meters[i]?.meter;
    return meter !== undefined && !billed.has(meter);
  });
  const limits = [
    ...view.limits.filter((l) => !(l.key === 'passes.live' && billed.has('live_passes'))),
    ...periodCaps,
  ].filter((l) => l.used !== null && l.limit !== 0);
  const soft = usage
    ? SOFT.flatMap((id) => {
        const t = plan.subscription?.meters?.[id];
        return t?.kind === 'review' ? [{ id, upTo: t.upTo }] : [];
      })
    : [];
  const cells = [
    ...soft.map((m) => ({
      key: m.id,
      label: COPY.soft[m.id],
      value: usage ? usedOf(usage, m.id) : 0,
      limit: m.upTo ?? null,
    })),
    ...limits.map((l) => ({ key: l.key, label: l.label, value: l.used ?? 0, limit: l.limit })),
  ];
  const resets = plan.meters[0]?.resetsAt ?? usage?.endMs;
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-4">
      <header className="flex items-baseline justify-between gap-3">
        <h2 id={headingId} className="text-base font-semibold text-fg-strong">
          {COPY.usage}
          {usage ? ` · ${formatMonthYear(`${usage.period}-01`)}` : ''}
        </h2>
        {resets ? (
          <span className="text-xs text-fg-muted">
            Resets {formatShortDateIn(resets, timeZone)}
          </span>
        ) : null}
      </header>
      {usage === undefined ? (
        <SkeletonRows label="Loading usage" rows={4} />
      ) : (
        <div className="flex flex-col gap-3">
          {live ? <UsageChart daily={daily} /> : null}
          {cells.length > 0 ? (
            <section
              aria-label={COPY.limits}
              className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-x-4 gap-y-3"
            >
              {cells.map((c) => (
                <PunchMeter
                  key={c.key}
                  size="cell"
                  label={c.label}
                  value={c.value}
                  limit={c.limit}
                  className={
                    c.value === 0 && meterState(c.value, c.limit) === 'ok' ? 'is-quiet' : undefined
                  }
                />
              ))}
            </section>
          ) : null}
        </div>
      )}
    </section>
  );
}
