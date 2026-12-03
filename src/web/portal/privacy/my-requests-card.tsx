import { FileLock2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { DATA_REQUEST_COPY } from '@/shared/copy/data-requests.ts';
import { RequestStatePill } from '@/web/admin/privacy/state-pill.tsx';
import { formatDay } from '@/web/lib/format.ts';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  ListRow,
  ListRows,
  QueryFailed,
  SkeletonRows,
  StateView,
  toast,
} from '@/web/ui/index.ts';
import { AskDialog } from './ask-dialog.tsx';
import { useMyRequests, useWithdrawRequest } from './queries.ts';

/** The holder's own data requests, with a way to ask and to withdraw an open one. */
export function MyRequestsCard() {
  const query = useMyRequests();
  const withdraw = useWithdrawRequest();
  const [asking, setAsking] = useState(false);
  const [leaving, setLeaving] = useState<string>();
  const items = query.data?.items ?? [];
  return (
    <Card>
      <CardHeader
        title={DATA_REQUEST_COPY.portalTitle}
        actions={
          <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
            {DATA_REQUEST_COPY.ask}
          </Button>
        }
      />
      <CardBody>
        {query.isPending ? (
          <SkeletonRows rows={2} label="Loading requests" />
        ) : query.isError ? (
          <QueryFailed
            error={query.error}
            subject="Requests"
            onRetry={() => query.refetch()}
            compact
          />
        ) : items.length === 0 ? (
          <StateView size="inline" art="log" mood="flat" title={DATA_REQUEST_COPY.none} />
        ) : (
          <ListRows label="Your data requests">
            {items.map((r) => (
              <ListRow
                key={r.id}
                rowId={r.id}
                leading={<FileLock2 aria-hidden />}
                title={r.orgName}
                pills={
                  <>
                    <RequestStatePill state={r.state} />
                    {r.exportReady ? (
                      <Badge tone="success">{DATA_REQUEST_COPY.exportReady}</Badge>
                    ) : null}
                  </>
                }
                meta={`${DATA_REQUEST_COPY.kind[r.kind]} · ${
                  r.closedAt === null
                    ? DATA_REQUEST_COPY.due(formatDay(r.dueAt))
                    : DATA_REQUEST_COPY.closed(formatDay(r.closedAt))
                }`}
                trailing={
                  r.state === 'open' ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      iconStart={<Undo2 aria-hidden />}
                      aria-label={`${DATA_REQUEST_COPY.withdraw} request to ${r.orgName}`}
                      onClick={() => setLeaving(r.id)}
                    >
                      {DATA_REQUEST_COPY.withdraw}
                    </Button>
                  ) : undefined
                }
              />
            ))}
          </ListRows>
        )}
      </CardBody>
      <AskDialog open={asking} onOpenChange={setAsking} />
      <ConfirmDialog
        open={leaving !== undefined}
        onOpenChange={(o) => !o && setLeaving(undefined)}
        title={DATA_REQUEST_COPY.withdrawConfirm}
        confirmLabel={DATA_REQUEST_COPY.withdraw}
        onConfirm={async () => {
          if (!leaving) return;
          await withdraw.mutateAsync(leaving);
          toast.success('Request withdrawn');
        }}
      />
    </Card>
  );
}
