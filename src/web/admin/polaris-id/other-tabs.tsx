import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { BUDGET_LABEL } from '@/shared/copy/idp-platform.ts';
import { clearBreakerConfirm } from '@/web/lib/confirms-idp.ts';
import {
  Button,
  Callout,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  KeyValue,
} from '@/web/ui/index.ts';
import { IdpCallsCard } from './idp-calls-card.tsx';
import { IdpDriftCard } from './idp-drift-card.tsx';
import { useIdpActions } from './idp-queries.ts';
import type { Status } from './states.tsx';

/** Until the Groups tab lands: the way to the custom groups. */
export function GroupsPanel() {
  return (
    <Card>
      <CardHeader
        title="Custom groups"
        actions={
          <Button asChild size="sm" variant="outline">
            <Link to="/admin/platform/groups">Manage</Link>
          </Button>
        }
      />
    </Card>
  );
}

/** The SCIM breaker and the differences, as they were on Settings. */
export function SyncPanel({
  status,
  busy,
  onStarted,
}: {
  status: Status;
  busy: boolean;
  onStarted: (operationId: string) => void;
}) {
  const { clearBreaker } = useIdpActions();
  const [ask, setAsk] = useState(false);
  const copy = clearBreakerConfirm();
  return (
    <div className="flex flex-col gap-6">
      {status.breakerOpen ? (
        <Callout
          tone="danger"
          title="SCIM breaker tripped"
          actionsAside
          actions={
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsk(true)}>
              Clear breaker
            </Button>
          }
        >
          Sessions it held back stay held until you clear it.
        </Callout>
      ) : null}
      <IdpDriftCard buddy={!busy} />
      <ConfirmDialog
        open={ask}
        onOpenChange={setAsk}
        title={copy.title}
        description={copy.description}
        confirmLabel={copy.confirmLabel}
        destructive
        onConfirm={async () => onStarted((await clearBreaker.mutateAsync()).id)}
      />
    </div>
  );
}

/** The call budgets and the calls ledger. */
export function ActivityPanel({ status }: { status: Status }) {
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader title="Budgets" />
        <CardBody>
          <KeyValue
            items={Object.entries(status.budget).map(([bucket, b]) => ({
              label: BUDGET_LABEL[bucket] ?? bucket,
              value: `${b.day} of ${b.limit} today`,
            }))}
          />
        </CardBody>
      </Card>
      <IdpCallsCard />
    </div>
  );
}
