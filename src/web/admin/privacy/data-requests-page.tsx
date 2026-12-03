import { useNavigate } from '@tanstack/react-router';
import { FileLock2, Plus } from 'lucide-react';
import { useState } from 'react';
import {
  type DataRequest,
  type DataRequestState,
  DataRequestStateSchema,
} from '@/shared/contracts/data-requests.ts';
import type { OrgMembership } from '@/shared/contracts/org-membership.ts';
import { DATA_REQUEST_COPY, DATA_REQUEST_STATE_TEXT, PRIVACY_COPY } from '@/shared/copy/privacy.ts';
import { formatDay } from '@/web/lib/format.ts';
import {
  Badge,
  Button,
  Card,
  CardBody,
  ListRow,
  ListRows,
  LoadMore,
  PageHeader,
  RowLink,
  Select,
  SkeletonRows,
  StateView,
} from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { NewRequestDialog } from './new-request-dialog.tsx';
import { useDataRequests } from './queries.ts';
import { RequestStatePill } from './state-pill.tsx';

const ALL = 'all';
const STATES = [
  { value: ALL, label: DATA_REQUEST_COPY.allStates },
  ...DataRequestStateSchema.options.map((value) => ({
    value,
    label: DATA_REQUEST_STATE_TEXT[value],
  })),
];

export const requestTitle = (r: Pick<DataRequest, 'kind' | 'contactEmail'>) =>
  r.contactEmail ?? DATA_REQUEST_COPY.holder;

function meta(r: DataRequest) {
  const parts: string[] = [DATA_REQUEST_COPY.kind[r.kind], DATA_REQUEST_COPY.passes(r.passCount)];
  parts.push(
    r.closedAt === null
      ? DATA_REQUEST_COPY.due(formatDay(r.dueAt))
      : DATA_REQUEST_COPY.closed(formatDay(r.closedAt)),
  );
  return parts.join(' · ');
}

/** Holder data requests of one organization, newest first. Mounted after the org gate. */
export function DataRequestsPage({
  orgId,
  membership,
}: {
  orgId: string;
  membership: OrgMembership;
}) {
  const navigate = useNavigate();
  const canManage = membership.capabilities.includes('org:manage');
  const [state, setState] = useState(ALL);
  const [filing, setFiling] = useState(false);
  const query = useDataRequests(orgId, state === ALL ? undefined : (state as DataRequestState));
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <PageHeader
        title={DATA_REQUEST_COPY.title}
        actions={
          canManage ? (
            <Button iconStart={<Plus aria-hidden />} onClick={() => setFiling(true)}>
              {DATA_REQUEST_COPY.new}
            </Button>
          ) : undefined
        }
      />
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            label={DATA_REQUEST_COPY.filterState}
            set={state !== ALL}
            options={STATES}
            value={state}
            onValueChange={setState}
            className="w-auto min-w-36 max-w-56"
          />
        </div>
        <Card>
          <CardBody>
            {query.isPending ? (
              <SkeletonRows rows={4} label="Loading requests" />
            ) : query.isError ? (
              <QueryFailed
                error={query.error}
                subject="Requests"
                onRetry={() => query.refetch()}
                compact
              />
            ) : items.length === 0 ? (
              <StateView
                size="inline"
                art="log"
                mood="flat"
                title={state === ALL ? DATA_REQUEST_COPY.none : DATA_REQUEST_COPY.noneHere}
              />
            ) : (
              <ListRows label="Data requests">
                {items.map((r) => (
                  <ListRow
                    key={r.id}
                    rowId={r.id}
                    leading={<FileLock2 aria-hidden />}
                    title={
                      <RowLink
                        to="/admin/o/$orgId/privacy/$requestId"
                        params={{ orgId, requestId: r.id }}
                      >
                        {requestTitle(r)}
                      </RowLink>
                    }
                    pills={
                      <>
                        <RequestStatePill state={r.state} />
                        {r.overdue ? (
                          <Badge tone="danger">{PRIVACY_COPY.requestOverdue}</Badge>
                        ) : null}
                      </>
                    }
                    meta={meta(r)}
                  />
                ))}
              </ListRows>
            )}
            {items.length > 0 ? (
              <LoadMore query={query} shown={items.length} noun={['request', 'requests']} />
            ) : null}
          </CardBody>
        </Card>
      </div>
      <NewRequestDialog
        orgId={orgId}
        open={filing}
        onOpenChange={setFiling}
        onCreated={(requestId) =>
          void navigate({
            to: '/admin/o/$orgId/privacy/$requestId',
            params: { orgId, requestId },
          })
        }
      />
    </>
  );
}
