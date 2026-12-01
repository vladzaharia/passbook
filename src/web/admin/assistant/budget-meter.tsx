import type { AssistantBudget } from '@/shared/contracts/assistant.ts';
import { cn } from '@/web/lib/cn.ts';
import { formatMoney } from '@/web/lib/format.ts';
import { Card, CardBody, CardHeader } from '@/web/ui/index.ts';
import { monthName, spentPercent } from './budget-math.ts';

const TICKS = [
  { at: 50, label: '50%' },
  { at: 80, label: '80%' },
  { at: 100, label: 'Cap' },
] as const;

/** Spend against the monthly cap; ticks sit at the alert thresholds. */
export function BudgetMeter({ budget }: { budget: AssistantBudget }) {
  const pct = spentPercent(budget);
  const spent = formatMoney(budget.spentUsd, 'USD');
  const cap = formatMoney(budget.budgetUsd, 'USD');
  return (
    <Card>
      <CardHeader title={`Spend in ${monthName(budget.month)}`} />
      <CardBody className="flex flex-col gap-5">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <b className="text-2xl font-semibold tabular-nums text-fg-strong">{spent}</b>
          <span className="text-sm text-fg-muted">of {cap}</span>
        </p>
        <div className="pb-6">
          {/* biome-ignore lint/a11y/useSemanticElements: segmented bar with ticks */}
          <div
            role="meter"
            aria-label="Spend against the monthly cap"
            aria-valuemin={0}
            aria-valuemax={budget.budgetUsd}
            aria-valuenow={Math.min(budget.spentUsd, budget.budgetUsd)}
            aria-valuetext={`${spent} of ${cap}`}
            className="relative h-2.5 rounded-full bg-surface-sunken"
          >
            <div
              className={cn(
                'h-full rounded-full transition-[width] duration-(--wl-dur-enter)',
                pct >= 100 ? 'bg-danger' : pct >= 80 ? 'bg-warning' : 'bg-accent',
              )}
              style={{ width: `${pct}%` }}
            />
            {TICKS.map((t) => (
              <span
                key={t.at}
                className="absolute top-0 flex h-full flex-col items-center"
                style={{ left: `${t.at}%`, translate: t.at === 100 ? '-100%' : '-50%' }}
              >
                <i className="block h-full w-px bg-border-strong" />
                <span
                  className={cn(
                    'absolute top-full mt-1 text-xs text-fg-muted',
                    t.at === 100 && 'right-0',
                  )}
                >
                  {t.label}
                </span>
              </span>
            ))}
          </div>
        </div>
      </CardBody>
    </Card>
  );
}
