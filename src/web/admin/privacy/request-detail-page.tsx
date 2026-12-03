import { useQueryClient } from '@tanstack/react-query';
import { Check, Clock, Undo2, X } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { DataRequest } from '@/shared/contracts/data-requests.ts';
import type { OrgMembership } from '@/shared/contracts/org-membership.ts';
import { DATA_REQUEST_COPY, PRIVACY_COPY, VERIFIED_BY_TEXT } from '@/shared/copy/privacy.ts';
import { formatCount, formatDateTime } from '@/web/lib/format.ts';
import { orgPath } from '@/web/lib/scope.ts';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  DropdownMenuItem,
  detailError,
  KeyValue,
  MoreMenu,
  PageHeader,
  SkeletonDetail,
  TwoPane,
  toast,
} from '@/web/ui/index.ts';
import { useOrgTimeZone } from '../settings/use-org-time-zone.ts';
import { requestTitle } from './data-requests-page.tsx';
import { DeclineDialog } from './decline-dialog.tsx';
import { ExtendDialog } from './extend-dialog.tsx';
import { useGraceLine } from './grace.ts';
import { useDataRequest, useRequestAction } from './queries.ts';
import { ReceiptCard } from './receipt-card.tsx';
import { RequestStatePill } from './state-pill.tsx';

type Dialog = 'approve' | 'decline' | 'extend' | 'withdraw' | undefined;

const F = DATA_REQUEST_COPY.facts;

function facts(r: DataRequest) {
  return [
    { label: F.kind, value: DATA_REQUEST_COPY.kind[r.kind] },
    { label: F.filed, value: formatDateTime(r.createdAt) },
    {
      label: r.closedAt === null ? F.due : F.closed,
      value: formatDateTime(r.closedAt ?? r.dueAt),
    },
    { label: F.passes, value: formatCount(r.passCount) },
    {
      label: F.checked,
      value: r.verifiedBy ? VERIFIED_BY_TEXT[r.verifiedBy] : DATA_REQUEST_COPY.holder,
    },
    { label: F.note, value: r.note },
    {
      label: F.decline,
      value: r.declineReason ? DATA_REQUEST_COPY.decline[r.declineReason] : null,
    },
    { label: F.response, value: r.response },
  ].filter((i) => i.value !== null && i.value !== '');
}

/** One request: facts, the actions its state allows, and the receipt once erased. */
export function RequestDetailPage({
  orgId,
  requestId,
  membership,
}: {
  orgId: string;
  requestId: string;
  membership: OrgMembership;
}) {
  const canManage = membership.capabilities.includes('org:manage');
  const query = useDataRequest(orgId, requestId);
  const action = useRequestAction(orgId);
  const [dialog, setDialog] = useState<Dialog>();
  const client = useQueryClient();
  const refresh = useCallback(
    () => void client.invalidateQueries({ queryKey: ['data-requests', orgId] }),
    [client, orgId],
  );
  const grace = useGraceLine(query.data?.startsAt ?? null, useOrgTimeZone(orgId), refresh);
  const list = orgPath(orgId, '/privacy');
  const crumbs = [{ label: DATA_REQUEST_COPY.title, to: list }];
  if (query.isPending) return <SkeletonDetail label="Loading request" />;
  if (query.isError)
    return detailError(query, {
      entity: 'dataRequest',
      noun: 'Request',
      to: list,
      back: DATA_REQUEST_COPY.title,
      header: <PageHeader title="Request" breadcrumbs={[...crumbs, { label: 'Request' }]} />,
    });
  const r = query.data;
  const open = r.state === 'open';
  const canWithdraw = open || (r.state === 'erasing' && grace !== null);
  const live = open || r.state === 'erasing' || r.state === 'on_hold';
  const erasure = r.kind === 'erasure';
  const run = (kind: 'approve' | 'withdraw', done: 'approved' | 'withdrawn') => async () => {
    await action.mutateAsync(
      kind === 'approve'
        ? { kind, id: r.id, body: { rowVersion: r.rowVersion } }
        : { kind, id: r.id, body: {} },
    );
    toast.success(DATA_REQUEST_COPY.toast[done]);
  };
  return (
    <>
      <PageHeader
        title={requestTitle(r)}
        breadcrumbs={[...crumbs, { label: requestTitle(r) }]}
        meta={
          <>
            <RequestStatePill state={r.state} />
            {r.overdue ? <Badge tone="danger">{PRIVACY_COPY.requestOverdue}</Badge> : null}
          </>
        }
        actions={
          canManage && live ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {open ? (
                <>
                  <Button iconStart={<Check aria-hidden />} onClick={() => setDialog('approve')}>
                    {DATA_REQUEST_COPY.approve}
                  </Button>
                  <Button
                    variant="outline"
                    iconStart={<X aria-hidden />}
                    onClick={() => setDialog('decline')}
                  >
                    {DATA_REQUEST_COPY.declineAction}
                  </Button>
                </>
              ) : null}
              {!r.extended || canWithdraw ? (
                <MoreMenu>
                  {!r.extended ? (
                    <DropdownMenuItem onSelect={() => setDialog('extend')}>
                      <Clock aria-hidden />
                      {DATA_REQUEST_COPY.extend}
                    </DropdownMenuItem>
                  ) : null}
                  {canWithdraw ? (
                    <DropdownMenuItem destructive onSelect={() => setDialog('withdraw')}>
                      <Undo2 aria-hidden />
                      {DATA_REQUEST_COPY.withdraw}
                    </DropdownMenuItem>
                  ) : null}
                </MoreMenu>
              ) : null}
            </div>
          ) : undefined
        }
      />
      <TwoPane aside={r.receiptId ? <ReceiptCard orgId={orgId} id={r.id} /> : null}>
        {r.state === 'on_hold' ? (
          <Callout tone="warning">{PRIVACY_COPY.requestOnHold}</Callout>
        ) : null}
        {grace ? <Callout tone="info">{grace}</Callout> : null}
        {r.state === 'erasing' && !grace ? (
          <Callout tone="info">{DATA_REQUEST_COPY.progress[r.phase ?? 'passes']}</Callout>
        ) : null}
        <Card>
          <CardHeader title={DATA_REQUEST_COPY.detailsTitle} />
          <CardBody className="flex flex-col gap-4">
            <KeyValue items={facts(r)} />
            {r.erasedCounts ? (
              <p className="text-sm text-fg">{PRIVACY_COPY.requestErased(r.erasedCounts.passes)}</p>
            ) : null}
          </CardBody>
        </Card>
      </TwoPane>
      <ConfirmDialog
        open={dialog === 'approve'}
        onOpenChange={(o) => !o && setDialog(undefined)}
        title={DATA_REQUEST_COPY.approveTitle}
        description={
          erasure
            ? DATA_REQUEST_COPY.approveConfirm(DATA_REQUEST_COPY.passes(r.passCount))
            : undefined
        }
        confirmLabel={DATA_REQUEST_COPY.approve}
        destructive={erasure}
        onConfirm={run('approve', 'approved')}
      />
      <ConfirmDialog
        open={dialog === 'withdraw'}
        onOpenChange={(o) => !o && setDialog(undefined)}
        title={DATA_REQUEST_COPY.withdrawConfirm}
        confirmLabel={DATA_REQUEST_COPY.withdraw}
        onConfirm={run('withdraw', 'withdrawn')}
      />
      <DeclineDialog
        orgId={orgId}
        id={r.id}
        open={dialog === 'decline'}
        onOpenChange={(o) => !o && setDialog(undefined)}
      />
      <ExtendDialog
        orgId={orgId}
        id={r.id}
        open={dialog === 'extend'}
        onOpenChange={(o) => !o && setDialog(undefined)}
      />
    </>
  );
}
