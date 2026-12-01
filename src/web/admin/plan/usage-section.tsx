import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import type { Usage, UsageDaily } from '@/shared/contracts/usage.ts';
import { PLAN_SLEEVE_COPY as COPY } from '@/shared/copy/plan-sleeve.ts';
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
  const view = viewOfOrgPlan(plan);
  const limits = [
    ...view.limits.filter((l) => !(l.key === 'passes.live' && billed.has('live_passes'))),
    ...view.meters.filter((m) => m.key === 'ai.credits'),
  ].filter((l) => l.used !== null && l.limit !== 0);
  const soft = usage
    ? SOFT.flatMap((id) => {
        const t = plan.subscription?.meters?.[id];
        return t?.kind === 'review' ? [{ id, upTo: t.upTo }] : [];
      })
    : [];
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
          {rows.map((r) => (
            <div key={r.id} className="flex flex-col gap-2">
              <PunchMeter
                size="stack"
                label={r.id === 'live_passes' ? `${r.label} · ${COPY.busiestDay}` : r.label}
                value={r.value}
                limit={r.limit}
                hard={r.hard}
                extra={r.extra}
              />
              {r.id === 'live_passes' ? <UsageChart daily={daily} /> : null}
            </div>
          ))}
          {soft.length > 0 ? (
            <div className="flex flex-col gap-1">
              {soft.map((s) => (
                <PunchMeter
                  key={s.id}
                  size="compact"
                  label={COPY.soft[s.id]}
                  value={usage ? usedOf(usage, s.id) : 0}
                  limit={s.upTo ?? null}
                />
              ))}
            </div>
          ) : null}
        </div>
      )}
      {limits.length > 0 ? (
        <section className="flex flex-col gap-1" aria-label={COPY.limits}>
          {limits.map((l) => (
            <PunchMeter
              key={l.key}
              size="compact"
              label={l.label}
              value={l.used ?? 0}
              limit={l.limit}
            />
          ))}
        </section>
      ) : null}
    </section>
  );
}
