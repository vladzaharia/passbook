import { Ban, CircleCheck, Pencil, Plus, UserRound } from 'lucide-react';
import { lazy, Suspense, useCallback, useState } from 'react';
import type { ScanHost } from '@/shared/contracts/scan-hosts.ts';
import { removeHostConfirm } from '@/web/lib/confirms-hosts.ts';
import { useDebounced } from '@/web/lib/debounce.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  FilterBar,
  QueryFailed,
  RowActions,
  StatusPill,
  toast,
} from '@/web/ui/index.ts';
import { OrgChooser } from '@/web/ui/layout/org-chooser.tsx';
import { useEntitled } from '../plan-gate.ts';
import { HostDialog } from './host-dialog.tsx';
import { HOST_SEARCH_MAX, useEditHost, useHosts } from './hosts-api.ts';

const IncludedGate = lazy(() =>
  import('@/web/ui/included-gate.tsx').then((m) => ({ default: m.IncludedGate })),
);

type Dialog =
  | { type: 'add' }
  | { type: 'edit'; host: ScanHost }
  | { type: 'remove'; host: ScanHost };

export function HostsTab() {
  const { orgId, membership } = useOrgScope();
  if (!orgId) return <OrgChooser inline />;
  const canManage = membership?.capabilities.includes('scanning:manage') ?? false;
  return <OrgHosts key={`${orgId}:${canManage}`} orgId={orgId} canManage={canManage} />;
}

function OrgHosts({ orgId, canManage }: { orgId: string; canManage: boolean }) {
  const entitled = useEntitled(orgId, 'scanning.selfCheckIn');
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 250);
  const hosts = useHosts(orgId, q);
  const edit = useEditHost(orgId);
  const [dialog, setDialog] = useState<Dialog>();
  const restore = useCallback(
    (host: ScanHost) => {
      if (edit.isPending) return;
      edit.mutate(
        { host, body: { active: true } },
        {
          onSuccess: () => toast.success(`${host.displayName} restored`),
          onError: (cause) => toast.error(cause, 'Could not restore'),
        },
      );
    },
    [edit],
  );
  const actionCell = useCallback(
    ({ row }: { row: { original: ScanHost } }) => {
      if (!canManage) return null;
      const host = row.original;
      return (
        <RowActions
          label={`Actions for ${host.displayName}`}
          actions={[
            { label: 'Edit', icon: Pencil, onSelect: () => setDialog({ type: 'edit', host }) },
            host.active
              ? {
                  label: 'Remove',
                  icon: Ban,
                  destructive: true,
                  onSelect: () => setDialog({ type: 'remove', host }),
                }
              : { label: 'Restore', icon: CircleCheck, onSelect: () => restore(host) },
          ]}
        />
      );
    },
    [canManage, restore],
  );
  if (!entitled) {
    return (
      <Suspense fallback={null}>
        <IncludedGate feature="scanning.selfCheckIn" orgId={orgId} />
      </Suspense>
    );
  }

  const columns: DataColumnDef<ScanHost, never>[] = [
    {
      id: 'name',
      header: 'Name',
      meta: { grow: true },
      cell: ({ row }) => (
        <span className="inline-flex min-w-0 items-center gap-2 font-medium text-fg-strong">
          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface-sunken text-fg-muted">
            <UserRound aria-hidden className="size-4" />
          </span>
          <span className="truncate">{row.original.displayName}</span>
        </span>
      ),
    },
    {
      id: 'email',
      header: 'Email',
      meta: { hideBelow: 'md' },
      cell: ({ row }) => <span className="break-all">{row.original.email}</span>,
    },
    {
      id: 'notify',
      header: 'Notify',
      cell: ({ row }) => <Badge className="min-h-6">{row.original.notify ? 'On' : 'Off'}</Badge>,
    },
    {
      id: 'status',
      header: 'Status',
      meta: { hideBelow: 'sm' },
      cell: ({ row }) => (
        <StatusPill status={row.original.active ? 'active' : 'disabled'}>
          {row.original.active ? 'Active' : 'Removed'}
        </StatusPill>
      ),
    },
    {
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      cell: actionCell,
    },
  ];
  const rows = hosts.data?.pages.flatMap((page) => page.items) ?? [];
  const bare = !hosts.isPending && !hosts.isError && rows.length === 0 && !q;
  const add = () => setDialog({ type: 'add' });
  const removing = dialog?.type === 'remove' ? dialog.host : undefined;
  return (
    <div className="grid gap-4">
      {hosts.isError ? (
        <QueryFailed
          error={hosts.error}
          subject="hosts"
          orgId={orgId}
          onRetry={() => hosts.refetch()}
        />
      ) : (
        <>
          {bare ? null : (
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <FilterBar
                  search={{
                    value: text,
                    onChange: (value) => setText(value.slice(0, HOST_SEARCH_MAX)),
                    placeholder: 'Search hosts',
                  }}
                  filters={[]}
                  onClear={() => setText('')}
                />
              </div>
              {canManage ? (
                <Button iconStart={<Plus aria-hidden />} onClick={add}>
                  Add host
                </Button>
              ) : null}
            </div>
          )}
          <DataTable
            caption="Hosts"
            data={rows}
            columns={columns}
            getRowId={(host) => host.id}
            loading={hosts.isPending}
            fetching={hosts.isFetching && !hosts.isPending}
            empty={
              <EmptyState
                art="people"
                title={q ? 'No hosts match' : 'No hosts yet'}
                action={canManage && !q ? <Button onClick={add}>Add host</Button> : undefined}
              />
            }
          />
          {hosts.hasNextPage ? (
            <Button
              variant="ghost"
              disabled={hosts.isFetchingNextPage}
              onClick={() => void hosts.fetchNextPage()}
            >
              Show more hosts
            </Button>
          ) : null}
        </>
      )}
      {canManage && (dialog?.type === 'add' || dialog?.type === 'edit') ? (
        <HostDialog
          orgId={orgId}
          host={dialog.type === 'edit' ? dialog.host : undefined}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {canManage && removing ? (
        <ConfirmDialog
          open
          destructive
          onOpenChange={(open) => !open && setDialog(undefined)}
          {...removeHostConfirm(removing.displayName)}
          onConfirm={async () => {
            await edit.mutateAsync({ host: removing, body: { active: false } });
            toast.success(`${removing.displayName} removed`);
          }}
        />
      ) : null}
    </div>
  );
}
