import { Archive, Link2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { LinkDto } from '@/shared/contracts/connections-links.ts';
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
import { LinkDialog } from './link-dialog.tsx';
import { useLinks, useUnlink } from './sync-api.ts';
import { unlinkConfirm } from './sync-confirms.ts';

type Filter = 'all' | 'primary' | 'tombstoned';

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'primary', label: 'Primary' },
  { value: 'tombstoned', label: 'Tombstoned' },
] as const;

function LinkState({ link }: { link: LinkDto }) {
  if (link.state !== 'active')
    return <StatusPill status="tombstoned" tone="neutral" icon={Archive} />;
  return link.role === 'primary' ? (
    <StatusPill status="primary" />
  ) : (
    <StatusPill status="secondary" tone="neutral" icon={Link2} />
  );
}

const pass = (l: LinkDto) => `Pass ${l.localId.slice(-8)}`;

/** The upstream objects bound to passes; Unlink removes the local binding only. */
export function LinksTab({
  connectionId,
  canManage,
}: {
  connectionId: string;
  canManage: boolean;
}) {
  const links = useLinks(connectionId);
  const unlink = useUnlink(connectionId);
  const [filter, setFilter] = useState<Filter>('all');
  const [target, setTarget] = useState<LinkDto>();
  const [binding, setBinding] = useState(false);
  const all = useMemo(() => links.data?.pages.flatMap((p) => p.items) ?? [], [links.data]);
  const rows = all.filter((l) =>
    filter === 'all'
      ? true
      : filter === 'primary'
        ? l.role === 'primary'
        : l.state === 'tombstoned',
  );
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isError } = links;
  // The list has no server filter: keep paging until the filter finds a row or the list ends.
  const searching = filter !== 'all' && rows.length === 0 && Boolean(hasNextPage) && !isError;
  useEffect(() => {
    if (searching && !isFetchingNextPage) void fetchNextPage();
  }, [searching, isFetchingNextPage, fetchNextPage]);
  const columns = useMemo<DataColumnDef<LinkDto, never>[]>(
    () => [
      {
        header: 'Pass',
        id: 'pass',
        cell: ({ row }) => (
          <RowLink to="/admin/passes/$passId" params={{ passId: row.original.localId }}>
            {pass(row.original)}
          </RowLink>
        ),
      },
      {
        header: 'Record',
        id: 'record',
        cell: ({ row }) => (
          <span className="min-w-0">
            <span className="block break-all font-mono text-xs">{row.original.externalId}</span>
            <span className="text-xs text-fg-muted">{row.original.objectType}</span>
          </span>
        ),
      },
      {
        header: 'State',
        id: 'state',
        cell: ({ row }) => <LinkState link={row.original} />,
      },
      {
        header: 'Last seen',
        id: 'seen',
        meta: { nowrap: true },
        cell: ({ row }) => formatDateTime(row.original.updatedAt),
      },
      ...(canManage
        ? [
            {
              header: 'Actions',
              id: 'actions',
              meta: { stackNoLabel: true },
              cell: ({ row }) =>
                row.original.state !== 'active' ? null : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="max-md:w-screen max-md:max-w-full"
                    aria-label={`Unlink ${row.original.externalId}`}
                    onClick={() => setTarget(row.original)}
                  >
                    Unlink
                  </Button>
                ),
            } satisfies DataColumnDef<LinkDto, never>,
          ]
        : []),
    ],
    [canManage],
  );
  if (links.isError && all.length === 0)
    return <QueryFailed error={links.error} subject="links" onRetry={() => links.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          label="Link filter"
          options={FILTERS}
          value={filter}
          onValueChange={setFilter}
        />
        {canManage ? (
          <Button variant="outline" onClick={() => setBinding(true)}>
            Link a record
          </Button>
        ) : null}
      </div>
      <DataTable
        caption="Links"
        loading={links.isPending || searching}
        fetching={links.isFetching && !links.isPending}
        data={rows}
        getRowId={(l) => l.id}
        columns={columns}
        filtered={filter !== 'all' && all.length > 0}
        empty={<StateView size="panel" art="plugs" title="No links yet" />}
        emptyFiltered={<StateView size="inline" art="plugs" title="No links here" />}
        footer={<LoadMore query={links} shown={all.length} noun={['link', 'links']} />}
      />
      <LinkDialog connectionId={connectionId} open={binding} onOpenChange={setBinding} />
      <ConfirmDialog
        open={target !== undefined}
        onOpenChange={(o) => !o && setTarget(undefined)}
        {...unlinkConfirm(target?.externalId ?? 'record')}
        destructive
        onConfirm={async () => {
          if (!target) return;
          await unlink.mutateAsync(target.id);
          toast.success('Unlinked');
        }}
      />
    </div>
  );
}
