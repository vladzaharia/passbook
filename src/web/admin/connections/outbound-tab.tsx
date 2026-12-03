import { CheckCircle2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { OpDto } from '@/shared/contracts/connections-ops.ts';
import { formatDateTime } from '../../lib/format.ts';
import type { DataColumnDef } from '../../ui/data-table-meta.ts';
import {
  Button,
  DataTable,
  LoadMore,
  RowLink,
  SegmentedControl,
  StateView,
  StatusPill,
  toast,
} from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import { OutboundRules } from './outbound-rules.tsx';
import { useOps, useOutbound, useRetryOp } from './sync-api.ts';

/** Attempts before an update is given up (X4's schedule). */
const MAX_ATTEMPTS = 9;

type Filter = 'all' | 'pending' | 'done' | 'dead';

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Queued' },
  { value: 'done', label: 'Done' },
  { value: 'dead', label: 'Failed' },
] as const;

const KIND = { create: 'Create', update: 'Update', delete: 'Delete' } as const;
const STATE = { pending: 'queued', done: 'done', dead: 'failed' } as const;

function when(op: OpDto): string {
  if (op.state === 'pending' && op.dueAt) return `Next try ${formatDateTime(op.dueAt)}`;
  return formatDateTime(op.updatedAt);
}

/** Updates sent to the connected system, with Retry on the ones that gave up. */
export function OutboundTab({
  connectionId,
  canManage,
  canDelete = false,
  paused = false,
}: {
  connectionId: string;
  canManage: boolean;
  canDelete?: boolean;
  paused?: boolean;
}) {
  const rules = useOutbound(connectionId);
  const [filter, setFilter] = useState<Filter>('all');
  const ops = useOps(connectionId, filter === 'all' ? undefined : filter);
  const retry = useRetryOp(connectionId);
  const rows = useMemo(() => ops.data?.pages.flatMap((p) => p.items) ?? [], [ops.data]);
  const columns = useMemo<DataColumnDef<OpDto, never>[]>(
    () => [
      {
        header: 'Update',
        id: 'update',
        cell: ({ row }) => (
          <span className="min-w-0">
            <span className="block font-medium text-fg-strong">
              {KIND[row.original.kind]} {row.original.objectType}
            </span>
            {row.original.passId ? (
              <RowLink to="/admin/passes/$passId" params={{ passId: row.original.passId }}>
                Pass {row.original.passId.slice(-8)}
              </RowLink>
            ) : null}
          </span>
        ),
      },
      {
        header: 'Status',
        id: 'status',
        cell: ({ row }) => (
          <span className="flex flex-col items-start gap-1">
            {row.original.state === 'done' ? (
              <StatusPill status="done" tone="success" icon={CheckCircle2} />
            ) : (
              <StatusPill status={STATE[row.original.state]} />
            )}
            {row.original.lastErrorCode && row.original.state !== 'done' ? (
              <code className="font-mono text-xs text-fg-muted">{row.original.lastErrorCode}</code>
            ) : null}
          </span>
        ),
      },
      {
        header: 'Attempts',
        id: 'attempts',
        meta: { nowrap: true },
        cell: ({ row }) => `${Math.min(row.original.attempts, MAX_ATTEMPTS)} of ${MAX_ATTEMPTS}`,
      },
      { header: 'When', id: 'when', meta: { nowrap: true }, cell: ({ row }) => when(row.original) },
      ...(canManage
        ? [
            {
              header: 'Actions',
              id: 'actions',
              meta: { stackNoLabel: true },
              cell: ({ row }) =>
                row.original.state === 'dead' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    busy="spin"
                    className="max-md:w-screen max-md:max-w-full"
                    loading={retry.isPending && retry.variables === row.original.id}
                    aria-label={`Retry ${KIND[row.original.kind].toLowerCase()} ${row.original.objectType}`}
                    onClick={() =>
                      retry
                        .mutateAsync(row.original.id)
                        .then(() => toast.success('Retry queued'))
                        .catch((e: unknown) => toast.error(e, 'Could not retry'))
                    }
                  >
                    Retry
                  </Button>
                ) : null,
            } satisfies DataColumnDef<OpDto, never>,
          ]
        : []),
    ],
    [canManage, retry],
  );
  if (ops.isError && rows.length === 0)
    return <QueryFailed error={ops.error} subject="the queue" onRetry={() => ops.refetch()} />;
  const off = rules.data?.enabled === false;
  return (
    <div className="flex flex-col gap-4">
      {rules.data ? (
        <OutboundRules
          connectionId={connectionId}
          rules={rules.data}
          canManage={canManage}
          canDelete={canDelete}
          paused={paused}
        />
      ) : null}
      {off ? <StateView size="panel" art="plugs" title="Outbound is off" /> : null}
      {off && rows.length === 0 && !ops.isPending ? null : (
        <>
          <SegmentedControl
            label="Update filter"
            options={FILTERS}
            value={filter}
            onValueChange={setFilter}
          />
          <DataTable
            caption="Outbound updates"
            loading={ops.isPending}
            fetching={ops.isFetching && !ops.isPending}
            data={rows}
            getRowId={(o) => o.id}
            columns={columns}
            filtered={filter !== 'all'}
            empty={<StateView size="panel" art="plugs" title="No updates sent yet" />}
            emptyFiltered={<StateView size="inline" art="plugs" title="No updates here" />}
            footer={<LoadMore query={ops} shown={rows.length} noun={['update', 'updates']} />}
          />
        </>
      )}
    </div>
  );
}
