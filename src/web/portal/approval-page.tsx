import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { MY_APPROVALS_COPY as COPY } from '@/shared/copy/my-approvals.ts';
import { SCAN_BADGE_COPY } from '@/shared/copy/scan-badges.ts';
import { formatDateTime } from '../lib/format.ts';
import {
  Badge,
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  PageHeader,
  QueryFailed,
  SkeletonRows,
  StateView,
  toast,
} from '../ui/index.ts';
import { disownApproval, myApprovalsKey, myApprovalsQuery } from './api.ts';

const TONE = { granted: 'accent', used: 'neutral', disowned: 'danger' } as const;

/** One override approved with the person's badge, from the receipt mail: what, who asked, and Not me. */
export function ApprovalPage({ overrideId }: { overrideId: string }) {
  const client = useQueryClient();
  const query = useQuery(myApprovalsQuery);
  const [asking, setAsking] = useState(false);
  const disown = useMutation({
    mutationFn: disownApproval,
    onSuccess: () => {
      toast.success(COPY.notMeDone);
      return client.invalidateQueries({ queryKey: myApprovalsKey });
    },
    onError: (e) => toast.error(e, 'Could not send'),
  });
  const row = query.data?.items.find((r) => r.id === overrideId);
  return (
    <>
      <PageHeader title={COPY.approvalsTitle} />
      {query.isPending ? <SkeletonRows rows={1} /> : null}
      {query.isError ? (
        <QueryFailed error={query.error} subject="approval" onRetry={() => query.refetch()} />
      ) : null}
      {query.data && !row ? (
        <StateView state="empty" art="passes" title={COPY.approvalsEmpty} />
      ) : null}
      {row ? (
        <Card className="max-w-xl">
          <CardBody className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 text-sm font-semibold text-fg-strong">{row.summary}</p>
              <Badge tone={TONE[row.state]}>{COPY.approvalState[row.state]}</Badge>
            </div>
            <p className="text-xs text-fg-muted">
              {COPY.approvalMeta
                .replace('{requester}', row.requester)
                .replace('{device}', row.device)}
              {' · '}
              {formatDateTime(row.at)}
            </p>
            {row.state === 'disowned' ? null : (
              <div>
                <Button variant="danger" onClick={() => setAsking(true)}>
                  {SCAN_BADGE_COPY.notMe}
                </Button>
              </div>
            )}
          </CardBody>
          <ConfirmDialog
            open={asking}
            onOpenChange={setAsking}
            title={`${SCAN_BADGE_COPY.notMe}?`}
            description={COPY.notMeConfirm}
            confirmLabel={SCAN_BADGE_COPY.notMe}
            destructive
            onConfirm={async () => {
              await disown.mutateAsync(row.id);
            }}
          />
        </Card>
      ) : null}
    </>
  );
}
