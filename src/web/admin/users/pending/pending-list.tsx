import { Send, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { PlatformInvitation } from '@/shared/contracts/platform-invitations.ts';
import { IDP_COPY } from '@/shared/copy/idp.ts';
import { PROVISION_COPY } from '@/shared/copy/platform-invite.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { revokeAccessConfirm } from '@/web/lib/confirms.ts';
import { formatDateTimeIn } from '@/web/lib/format.ts';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import {
  ConfirmDialog,
  DataTable,
  FilterBar,
  LoadMore,
  MetaLink,
  RowActions,
  StateView,
  StatusPill,
  toast,
} from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import {
  type PendingState,
  usePlatformInvitationActions,
  usePlatformInvitations,
} from '../queries.ts';

const STATES: readonly PendingState[] = ['pending', 'accepted', 'expired', 'revoked'];

function accessLabel(i: PlatformInvitation): string {
  const parts = [
    ...(i.developer ? [IDP_COPY.role.developer] : []),
    ...(i.support ? [IDP_COPY.role.support] : []),
    ...(i.personal ? [IDP_COPY.role.personal] : []),
    ...(i.groups.length
      ? [`${i.groups.length} ${i.groups.length === 1 ? 'group' : 'groups'}`]
      : []),
  ];
  return parts.join(', ') || '—';
}

export function PendingList() {
  const [state, setState] = useState<PendingState>('pending');
  const list = usePlatformInvitations(state);
  const actions = usePlatformInvitationActions();
  const [revoking, setRevoking] = useState<PlatformInvitation | null>(null);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);

  const resend = async (i: PlatformInvitation) => {
    try {
      await actions.resend.mutateAsync(i.id);
      toast.sent(PROVISION_COPY.resent);
    } catch (cause) {
      toast.error(cause, 'Could not resend');
    }
  };

  const columns: DataColumnDef<PlatformInvitation, never>[] = [
    {
      header: 'Who',
      id: 'who',
      cell: ({ row }) => (
        <div className="min-w-0">
          <span className="block truncate font-medium text-fg-strong">
            {row.original.name ?? row.original.email}
          </span>
          {row.original.name ? (
            <span className="block truncate text-xs text-fg-muted">{row.original.email}</span>
          ) : null}
        </div>
      ),
    },
    {
      header: 'Access',
      id: 'access',
      meta: { nowrap: true },
      cell: ({ row }) => accessLabel(row.original),
    },
    {
      header: 'Organization',
      id: 'org',
      meta: { nowrap: true },
      cell: ({ row }) => {
        const org = row.original.org;
        if (!org) return '—';
        return org.id ? (
          <MetaLink to="/admin/orgs/$orgId" params={{ orgId: org.id }}>
            {org.name}
          </MetaLink>
        ) : (
          org.name
        );
      },
    },
    {
      header: 'Sent',
      id: 'sent',
      meta: { nowrap: true, hideBelow: 'lg' },
      cell: ({ row }) =>
        row.original.createdAt ? formatDateTimeIn(row.original.createdAt, DEFAULT_TIME_ZONE) : '—',
    },
    {
      header: 'State',
      id: 'state',
      cell: ({ row }) => <StatusPill status={row.original.state} />,
    },
    {
      header: '',
      id: 'actions',
      meta: { stackNoLabel: true },
      cell: ({ row }) => {
        const i = row.original;
        const items = [
          ...(i.state === 'pending' || i.state === 'expired'
            ? [{ label: 'Resend', icon: Send, onSelect: () => void resend(i) }]
            : []),
          ...(i.state === 'pending'
            ? [{ label: 'Revoke', icon: Trash2, destructive: true, onSelect: () => setRevoking(i) }]
            : []),
        ];
        return <RowActions label={`Actions for ${i.email}`} actions={items} />;
      },
    },
  ];

  const confirm = revoking
    ? revokeAccessConfirm('invitations', revoking.name ?? revoking.email, { self: false, org: '' })
    : null;

  return (
    <>
      {list.isError && rows.length === 0 ? (
        <QueryFailed error={list.error} subject="Invitations" onRetry={() => list.refetch()} />
      ) : (
        <DataTable
          caption="Invitations"
          loading={list.isPending}
          fetching={list.isFetching && !list.isFetchingNextPage}
          data={rows}
          getRowId={(i) => i.id}
          toolbar={
            <FilterBar
              filters={[
                {
                  id: 'state',
                  label: 'State',
                  value: state,
                  defaultValue: 'pending',
                  options: STATES.map((s) => ({ value: s, label: PROVISION_COPY.states[s] })),
                  onChange: (value) => setState(value as PendingState),
                },
              ]}
              onClear={() => setState('pending')}
            />
          }
          empty={<StateView art="people" title="No invitations" />}
          footer={
            <LoadMore query={list} shown={rows.length} noun={['invitation', 'invitations']} />
          }
          columns={columns}
        />
      )}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(next) => !next && setRevoking(null)}
        {...(confirm ?? { title: '', confirmLabel: '', description: '', typed: false })}
        destructive
        onConfirm={async () => {
          if (!revoking) return;
          await actions.revoke.mutateAsync(revoking.id);
          toast.success(PROVISION_COPY.revoked);
        }}
      />
    </>
  );
}
