import { useQuery } from '@tanstack/react-query';
import { Badge, Card, CardHeader, QueryFailed, SkeletonRows } from '../ui/index.ts';
import { AccessSummary, accessCount } from '../ui/roles/index.ts';
import { myAccessQuery } from './api.ts';

/** What the signed-in person can reach, platform and organizations. Own data only. */
export function AccessSection() {
  const query = useQuery(myAccessQuery);
  return (
    <Card>
      <CardHeader
        title="Access"
        actions={
          query.data ? (
            <Badge tone="accent" className="tabular-nums">
              {accessCount(query.data)}
            </Badge>
          ) : null
        }
      />
      {query.isPending ? (
        <div className="p-4">
          <SkeletonRows rows={3} />
        </div>
      ) : null}
      {query.isError ? (
        <div className="p-4">
          <QueryFailed
            error={query.error}
            subject="access"
            onRetry={() => query.refetch()}
            compact
          />
        </div>
      ) : null}
      {query.data ? <AccessSummary access={query.data} /> : null}
    </Card>
  );
}
