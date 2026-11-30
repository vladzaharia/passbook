import type { SettingField } from '@/web/admin/settings/fields.ts';
import { SettingsForm } from '@/web/admin/settings/settings-form.tsx';
import {
  Badge,
  Callout,
  Card,
  CardBody,
  CardHeader,
  ErrorState,
  PageHeader,
  SkeletonRows,
} from '@/web/ui/index.ts';
import { PlatformSettingsSchema } from '@/shared/contracts/settings.ts';
import { AlertsCard } from './alerts-card.tsx';
import { assistantState, resetDate } from './budget-math.ts';
import { BudgetMeter } from './budget-meter.tsx';
import { KillSwitch } from './kill-switch.tsx';
import { useAssistantBudget } from './queries.ts';

const CAP_FIELDS: readonly SettingField[] = [
  {
    key: 'ai.monthlyBudgetUsd',
    label: 'Cap in dollars',
    kind: 'int',
    range: [0, 2000],
    suffix: '$',
    schema: PlatformSettingsSchema.shape['ai.monthlyBudgetUsd'],
  },
];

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
        <ErrorState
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
          <Card>
            <CardHeader title="Monthly cap" />
            <CardBody>
              <SettingsForm scope="platform" fields={CAP_FIELDS} />
            </CardBody>
          </Card>
          <AlertsCard budget={budget} />
        </div>
      )}
    </>
  );
}
