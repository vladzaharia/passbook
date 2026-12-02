import { UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { z } from 'zod';
import type { UserSummarySchema } from '@/shared/contracts/users.ts';
import { PROVISION_COPY } from '@/shared/copy/platform-invite.ts';
import { cn } from '@/web/lib/cn.ts';
import { useDebouncedCommit } from '@/web/lib/debounce.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { formatCount, formatDateTime } from '@/web/lib/format.ts';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import {
  Button,
  DataTable,
  EntityAvatar,
  FilterBar,
  LoadMore,
  MetaLink,
  PageHeader,
  RowLink,
  SegmentedControl,
  StateView,
  StatusPill,
} from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { personLabel } from '../../lib/format.ts';
import { useIdpConnected } from '../idp/status-queries.ts';
import { NewUserWizard } from './invite/new-user-wizard.tsx';
import { methodsLabel } from './labels.ts';
import { PendingList } from './pending/pending-list.tsx';
import { useUserList } from './queries.ts';
import type { UsersSearch } from './users-search.ts';

type UserRow = z.infer<typeof UserSummarySchema>;

const ALL = 'all';

const COLUMNS: DataColumnDef<UserRow, never>[] = [
  {
    header: 'User',
    id: 'user',
    cell: ({ row }) => {
      const u = row.original;
      const name = personLabel(u);
      return (
        <div
          className={cn(
            'flex min-h-10 min-w-0 items-center gap-3',
            u.status === 'disabled' && 'opacity-60',
          )}
        >
          <EntityAvatar kind="user" id={u.id} name={name} />
          <div className="min-w-0">
            <RowLink to="/admin/users/$userId" params={{ userId: u.id }}>
              {name}
            </RowLink>
            {u.name && u.primaryEmail ? (
              <span className="block truncate text-xs text-fg-muted">{u.primaryEmail}</span>
            ) : null}
          </div>
        </div>
      );
    },
  },
  {
    header: 'Status',
    id: 'status',
    cell: ({ row }) => <StatusPill status={row.original.status} />,
  },
  {
    header: 'Roles',
    id: 'roles',
    cell: ({ row }) =>
      row.original.lastRoles.length ? (
        <span className="flex flex-wrap gap-1">
          {row.original.lastRoles.map((r) => (
            <StatusPill key={r} status={r} />
          ))}
        </span>
      ) : (
        '—'
      ),
  },
  {
    header: 'Signs in with',
    id: 'methods',
    meta: { nowrap: true, hideBelow: 'lg' },
    cell: ({ row }) => methodsLabel(row.original.signInMethods),
  },
  {
    header: 'Passes',
    id: 'passes',
    meta: { numeric: true },
    cell: ({ row }) => (
      <div className="flex flex-col items-start gap-1 md:items-end">
        <span className="tabular-nums">{formatCount(row.original.passCount)}</span>
        {row.original.primaryEmail ? (
          <MetaLink
            to="/admin/users/$userId"
            params={{ userId: row.original.id }}
            hash="passes"
            aria-label={`Find passes for ${row.original.primaryEmail}`}
            className="inline-flex items-center text-xs text-accent-fg pointer-coarse:min-h-11"
          >
            Find passes
          </MetaLink>
        ) : null}
      </div>
    ),
  },
  {
    header: 'Last sign-in',
    id: 'last',
    meta: { nowrap: true, hideBelow: 'lg', stackHidden: true },
    cell: ({ row }) => formatDateTime(row.original.lastLoginAt, '—'),
  },
];

export function UsersPage({
  search,
  onSearch,
}: {
  search: UsersSearch;
  onSearch: (next: UsersSearch) => void;
}) {
  // Debounced so each keystroke does not hit the API or the history stack.
  const [text, setText] = useDebouncedCommit(
    search.q ?? '',
    (next) => onSearch({ ...search, q: next.trim() || undefined }),
    300,
  );

  const list = useUserList(search);
  const connected = useIdpConnected();
  const [inviting, setInviting] = useState(false);
  const view = search.view ?? 'users';
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const filtered = Boolean(search.q || search.status);

  const clear = () => {
    setText('');
    onSearch({});
  };

  return (
    <>
      <PageHeader
        title="Users"
        actions={
          connected ? (
            <Button iconStart={<UserPlus aria-hidden />} onClick={() => setInviting(true)}>
              New user
            </Button>
          ) : null
        }
      />
      {connected ? <NewUserWizard open={inviting} onOpenChange={setInviting} /> : null}
      {connected ? (
        <SegmentedControl
          label="View"
          className="mb-4 self-start"
          value={view}
          onValueChange={(next) =>
            onSearch({ ...search, view: next === 'pending' ? 'pending' : undefined })
          }
          options={[
            { value: 'users', label: 'Users' },
            { value: 'pending', label: PROVISION_COPY.pendingTab },
          ]}
        />
      ) : null}
      {view === 'pending' && connected ? (
        <PendingList />
      ) : list.isError && rows.length === 0 ? (
        <QueryFailed error={list.error} subject="Users" onRetry={() => list.refetch()} />
      ) : (
        <DataTable
          caption="Users"
          loading={list.isPending}
          fetching={list.isFetching && !list.isFetchingNextPage}
          data={rows}
          getRowId={(u) => u.id}
          filtered={filtered}
          toolbar={
            <FilterBar
              search={{ value: text, onChange: setText, placeholder: 'Search accounts' }}
              filters={[
                {
                  id: 'status',
                  label: 'Status',
                  value: search.status ?? ALL,
                  defaultValue: ALL,
                  options: [
                    { value: ALL, label: 'All' },
                    { value: 'active', label: 'Active' },
                    { value: 'disabled', label: 'Disabled' },
                  ],
                  onChange: (value) =>
                    onSearch({
                      ...search,
                      status: value === ALL ? undefined : (value as 'active' | 'disabled'),
                    }),
                },
              ]}
              onClear={clear}
            />
          }
          emptyFiltered={
            <StateView art={ENTITY.user.art} state="filtered" title="No users match" />
          }
          empty={<StateView art="people" title="No users yet" />}
          footer={<LoadMore query={list} shown={rows.length} noun={['user', 'users']} />}
          columns={COLUMNS}
        />
      )}
    </>
  );
}
