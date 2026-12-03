import { ACTIVITY_TAB as T } from '@/shared/copy/idp-page.ts';
import { BUDGET_LABEL } from '@/shared/copy/idp-platform.ts';
import { humanizeStatus } from '@/web/lib/status.ts';
import { Card, CardBody, CardHeader, KeyValue, StatusPill } from '@/web/ui/index.ts';
import type { Status } from '../states.tsx';
import { CallsCard } from './calls-card.tsx';

/** The day's call budgets, the breaker and the calls ledger. */
export function ActivityTab({ status }: { status: Status }) {
  const budgets = Object.entries(status.budget);
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title={T.budgets}
          actions={
            <StatusPill
              status={status.breakerOpen ? 'breaker_open' : 'breaker_closed'}
              tone={status.breakerOpen ? 'danger' : 'success'}
            >
              {`${T.breaker}: ${status.breakerOpen ? 'Open' : 'Closed'}`}
            </StatusPill>
          }
        />
        <CardBody>
          {budgets.length === 0 ? (
            <p className="text-sm text-fg-muted">{T.noBudgets}</p>
          ) : (
            <KeyValue
              items={budgets.map(([bucket, b]) => ({
                label: BUDGET_LABEL[bucket] ?? humanizeStatus(bucket),
                value: T.used(b.day, b.limit),
              }))}
            />
          )}
        </CardBody>
      </Card>
      <CallsCard />
    </div>
  );
}
