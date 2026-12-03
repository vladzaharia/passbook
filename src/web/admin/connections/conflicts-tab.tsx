import { useMemo, useState } from 'react';
import type { ConflictDto } from '@/shared/contracts/connections-conflicts.ts';
import { formatDateTime } from '../../lib/format.ts';
import type { DataColumnDef } from '../../ui/data-table-meta.ts';
import {
  Button,
  ConfirmDialog,
  DataTable,
  LoadMore,
  RowLink,
  SegmentedControl,
  StateView,
  StatusPill,
  toast,
} from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import { useConflicts, useResolveConflict } from './sync-api.ts';
import { resolveConflictConfirm } from './sync-confirms.ts';

type Filter = 'open' | 'resolved';

const FILTERS = [
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
] as const;

const show = (v: unknown): string =>
  v === null || v === undefined ? 'Empty' : typeof v === 'string' ? v : JSON.stringify(v);

/** Fields both sides changed. The master won; Resolve keeps one side for good. */
export function ConflictsTab({
  connectionId,
  canManage,
  source,
}: {
  connectionId: string;
  canManage: boolean;
  /** The connected system's name. */
  source: string;
}) {
  const [filter, setFilter] = useState<Filter>('open');
  const conflicts = useConflicts(connectionId, filter);
  const resolve = useResolveConflict(connectionId);
  const [target, setTarget] = useState<{ c: ConflictDto; keep: 'platform' | 'external' }>();
  const rows = useMemo(() => conflicts.data?.pages.flatMap((p) => p.items) ?? [], [conflicts.data]);
  const columns = useMemo<DataColumnDef<ConflictDto, never>[]>(
    () => [
      {
        header: 'Pass',
        id: 'pass',
        cell: ({ row }) => (
          <RowLink to="/admin/passes/$passId" params={{ passId: row.original.passId }}>
            Pass {row.original.passId.slice(-8)}
          </RowLink>
        ),
      },
      { header: 'Field', id: 'field', cell: ({ row }) => row.original.field },
      {
        header: 'PassBook',
        id: 'platform',
        cell: ({ row }) => <span className="break-all">{show(row.original.platformValue)}</span>,
      },
      {
        header: source,
        id: 'external',
        cell: ({ row }) => <span className="break-all">{show(row.original.externalValue)}</span>,
      },
      {
        header: 'Found',
        id: 'found',
        meta: { nowrap: true },
        cell: ({ row }) => formatDateTime(row.original.createdAt),
      },
      ...(filter === 'resolved'
        ? [
            {
              header: 'Kept',
              id: 'kept',
              cell: ({ row }) => (
                <StatusPill status="resolved">
                  {row.original.kept === 'platform' ? 'PassBook' : source}
                </StatusPill>
              ),
            } satisfies DataColumnDef<ConflictDto, never>,
          ]
        : canManage
          ? [
              {
                header: 'Actions',
                id: 'actions',
                meta: { stackNoLabel: true },
                cell: ({ row }) => (
                  <span className="flex gap-2 max-md:w-screen max-md:max-w-full max-md:flex-col">
                    {(['platform', 'external'] as const).map((keep) => (
                      <Button
                        key={keep}
                        size="sm"
                        variant="outline"
                        className="max-md:w-screen max-md:max-w-full"
                        aria-label={`Keep ${keep === 'platform' ? 'PassBook' : source} for ${row.original.field}`}
                        onClick={() => setTarget({ c: row.original, keep })}
                      >
                        {keep === 'platform' ? 'Keep PassBook' : `Keep ${source}`}
                      </Button>
                    ))}
                  </span>
                ),
              } satisfies DataColumnDef<ConflictDto, never>,
            ]
          : []),
    ],
    [canManage, filter, source],
  );
  if (conflicts.isError && rows.length === 0)
    return (
      <QueryFailed
        error={conflicts.error}
        subject="conflicts"
        onRetry={() => conflicts.refetch()}
      />
    );
  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        label="Conflict filter"
        options={FILTERS}
        value={filter}
        onValueChange={setFilter}
      />
      <DataTable
        caption="Conflicts"
        loading={conflicts.isPending}
        fetching={conflicts.isFetching && !conflicts.isPending}
        data={rows}
        getRowId={(c) => c.id}
        columns={columns}
        empty={
          <StateView
            size="panel"
            art="plugs"
            title={filter === 'open' ? 'No conflicts' : 'Nothing resolved yet'}
          />
        }
        footer={<LoadMore query={conflicts} shown={rows.length} noun={['conflict', 'conflicts']} />}
      />
      <ConfirmDialog
        open={target !== undefined}
        onOpenChange={(o) => !o && setTarget(undefined)}
        {...resolveConflictConfirm(target?.c.field ?? 'field', target?.keep ?? 'platform', source)}
        onConfirm={async () => {
          if (!target) return;
          await resolve.mutateAsync({ conflict: target.c, keep: target.keep });
          toast.success('Conflict resolved');
        }}
      />
    </div>
  );
}
