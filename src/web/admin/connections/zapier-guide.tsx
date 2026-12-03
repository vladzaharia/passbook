import { Card, CardBody, CardHeader, Skeleton } from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import { SetupSteps } from '../../ui/webhook-setup/index.ts';
import { useConnectionSetup } from './setup-api.ts';

/** The two-sided Zapier guide the API serves: the key made here, then pasted into the PassBook app there. */
export function ZapierGuide({ connectionId }: { connectionId: string }) {
  const setup = useConnectionSetup(connectionId);
  return (
    <Card>
      <CardHeader title="Set up" />
      <CardBody>
        {setup.isError ? (
          <QueryFailed
            compact
            subject="the guide"
            error={setup.error}
            onRetry={() => setup.refetch()}
          />
        ) : setup.data ? (
          <SetupSteps
            steps={setup.data.steps}
            values={{}}
            storageKey={`wallet-setup:${connectionId}`}
          />
        ) : (
          <Skeleton className="h-24 w-full" />
        )}
      </CardBody>
    </Card>
  );
}
