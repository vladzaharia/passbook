import { Badge, Callout, PageHeader, QueryFailed, SkeletonRows } from '@/web/ui/index.ts';
import { AlertsCard } from './alerts-card.tsx';
import { assistantState, resetDate } from './budget-math.ts';
import { BudgetMeter } from './budget-meter.tsx';
import { CapCard } from './cap-card.tsx';
import { KillSwitch } from './kill-switch.tsx';
import { useAssistantBudget } from './queries.ts';

const STATE_BADGE = {
  on: <Badge tone="success">On</Badge>,
  off: <Badge tone="warning">Off</Badge>,
  paused: <Badge tone="info">Paused</Badge>,
} as const;

/** Platform admins: this month's assistant spend, the cap, alerts and the kill switch. */
export function AssistantBudgetPage() {
  const query = useAssistantBudget();
  const budget = query.data;
  const state = budget ? assistantState(budget) : undefined;
  return (
    <>
      <PageHeader title="Assistant" meta={state ? STATE_BADGE[state] : undefined} />
      {query.isPending ? (
        <SkeletonRows rows={4} label="Loading assistant budget" />
      ) : budget === undefined ? (
        <QueryFailed
          subject="assistant budget"
          error={query.error}
          onRetry={() => query.refetch()}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {state === 'off' ? (
            <Callout tone="warning" title="Assistant is off">
              New runs are blocked in every org. Runs in progress stop and are not charged.
            </Callout>
          ) : null}
          {state === 'paused' ? (
            <Callout tone="info" title={`Assistant is paused until ${resetDate(budget.month)}.`}>
              Hit the monthly cap. Granted credits stay.
            </Callout>
          ) : null}
          <KillSwitch on={!budget.killed} />
          <BudgetMeter budget={budget} />
          <CapCard budgetUsd={budget.budgetUsd} />
          <AlertsCard budget={budget} />
        </div>
      )}
    </>
  );
}
