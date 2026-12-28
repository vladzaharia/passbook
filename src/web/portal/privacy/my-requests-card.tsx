import { useQueryClient } from '@tanstack/react-query';
import { Download, FileLock2, Undo2 } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { MyDataRequest } from '@/shared/contracts/data-requests.ts';
import { DATA_REQUEST_COPY } from '@/shared/copy/privacy.ts';
import { useGraceLine } from '@/web/admin/privacy/grace.ts';
import { RequestStatePill } from '@/web/admin/privacy/state-pill.tsx';
import { formatDay } from '@/web/lib/format.ts';
import { saveFromApi } from '@/web/lib/save-file.ts';
import {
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
import { ProfilePrivacyActions } from './profile-privacy.tsx';
import { exportPath, myRequestsKey, useMyRequests, useWithdrawRequest } from './queries.ts';

const save = (r: MyDataRequest) =>
  saveFromApi(
    exportPath(r.id),
    `data-request-${r.id}.json`,
    {},
    DATA_REQUEST_COPY.downloadFailed,
  ).catch((cause: unknown) => toast.error(cause, DATA_REQUEST_COPY.downloadFailed));

/** One request: its state, the copy to download once ready, and Withdraw while it is open or in its grace. */
function RequestRow({ r, onWithdraw }: { r: MyDataRequest; onWithdraw: () => void }) {
  const client = useQueryClient();
  const refresh = useCallback(
    () => void client.invalidateQueries({ queryKey: myRequestsKey }),
    [client],
  );
  const grace = useGraceLine(r.startsAt, r.timeZone, refresh);
  const canWithdraw = r.state === 'open' || (r.state === 'erasing' && grace !== null);
  const closed =
    r.closedAt === null
      ? DATA_REQUEST_COPY.due(formatDay(r.dueAt))
      : DATA_REQUEST_COPY.closed(formatDay(r.closedAt));
  return (
    <ListRow
      rowId={r.id}
      leading={<FileLock2 aria-hidden />}
      title={r.orgName}
      pills={<RequestStatePill state={r.state} />}
      meta={`${DATA_REQUEST_COPY.kind[r.kind]} · ${grace ?? closed}`}
      trailing={
        <>
          {r.state === 'done' && r.exportReady ? (
            <Button
              variant="outline"
              size="sm"
              iconStart={<Download aria-hidden />}
              onClick={() => void save(r)}
            >
              {DATA_REQUEST_COPY.download}
            </Button>
          ) : null}
          {canWithdraw ? (
            <Button
              variant="ghost"
              size="sm"
              iconStart={<Undo2 aria-hidden />}
              aria-label={DATA_REQUEST_COPY.withdrawLabel(r.orgName)}
              onClick={onWithdraw}
            >
              {DATA_REQUEST_COPY.withdraw}
            </Button>
          ) : null}
        </>
      }
    />
  );
}

/** The holder's own data requests, with a way to ask, to download a ready copy and to withdraw. */
export function MyRequestsCard() {
  const query = useMyRequests();
  const withdraw = useWithdrawRequest();
  const [asking, setAsking] = useState(false);
  const [leaving, setLeaving] = useState<MyDataRequest>();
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
              <RequestRow key={r.id} r={r} onWithdraw={() => setLeaving(r)} />
            ))}
          </ListRows>
        )}
        <ProfilePrivacyActions />
      </CardBody>
      <AskDialog open={asking} onOpenChange={setAsking} />
      <ConfirmDialog
        open={leaving !== undefined}
        onOpenChange={(o) => !o && setLeaving(undefined)}
        title={leaving ? DATA_REQUEST_COPY.withdrawConfirmFor(leaving.orgName) : ''}
        confirmLabel={DATA_REQUEST_COPY.withdraw}
        onConfirm={async () => {
          if (!leaving) return;
          await withdraw.mutateAsync(leaving.id);
          toast.success(DATA_REQUEST_COPY.toast.withdrawn);
        }}
      />
    </Card>
  );
}
