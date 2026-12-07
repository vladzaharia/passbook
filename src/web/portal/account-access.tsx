import { useQuery } from '@tanstack/react-query';
import { accessCountLabel, MY_ACCESS_EMPTY } from '@/shared/copy/my-access.ts';
import { Badge, Card, CardHeader, QueryFailed, SkeletonRows } from '../ui/index.ts';
import { AccessSummary, accessCount } from '../ui/roles/index.ts';
import { StateView } from '../ui/state-view.tsx';
import { myAccessQuery } from './api.ts';

/** What the signed-in person can reach, platform and organizations. Own data only. */
export function AccessSection() {
  const query = useQuery(myAccessQuery);
  const empty = !!query.data && accessCount(query.data) === 0 && !query.data.allOrgs;
  return (
    <Card>
      <CardHeader
        title="Access"
        actions={
          query.data && !empty ? (
            <Badge
              tone="accent"
              className="tabular-nums"
              aria-label={accessCountLabel(accessCount(query.data))}
            >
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
      {query.data && !empty ? <AccessSummary access={query.data} /> : null}
      {query.data && empty ? <StateView size="inline" art="lock" title={MY_ACCESS_EMPTY} /> : null}
    </Card>
  );
}
