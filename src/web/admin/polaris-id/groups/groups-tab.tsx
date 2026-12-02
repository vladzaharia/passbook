import { ArrowUpRight } from 'lucide-react';
import { useMemo } from 'react';
import type { Group } from '@/shared/contracts/idp-access.ts';
import { GROUPS_TAB as T } from '@/shared/copy/idp-page.ts';
import { formatCount } from '@/web/lib/format.ts';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import { Button, Card, CardHeader, DataTable, StatusPill } from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { groupLabel } from '../../platform/groups/group-ui.tsx';
import { useGroups } from '../../platform/groups/queries.ts';
import type { Status } from '../states.tsx';
import { GroupsFooter } from './groups-footer.tsx';
import { SignInGroupsCard } from './sign-in-groups.tsx';

type Link = 'linked' | 'notLinked' | 'renamed';
const linkOf = (g: Group): Link =>
  g.flags.includes('group_name_mismatch')
    ? 'renamed'
    : g.flags.includes('group_not_found')
      ? 'notLinked'
      : 'linked';
const TONE = { linked: 'success', notLinked: 'neutral', renamed: 'warning' } as const;

function columns(status: Status, onSetup: () => void): DataColumnDef<Group, never>[] {
  const onApp = new Set(status.client?.allowedRoles ?? []);
  return [
    {
      header: T.group,
      id: 'group',
      cell: ({ row }) => (
        <div className="min-w-0">
          <span className="text-fg-strong">{groupLabel(row.original)}</span>
          <code className="block truncate font-mono text-xs text-fg-muted">
            {row.original.name}
          </code>
        </div>
      ),
    },
    {
      header: T.linked,
      id: 'linked',
      cell: ({ row }) => {
        const link = linkOf(row.original);
        return (
          <StatusPill status={`group_link_${link}`} tone={TONE[link]}>
            {T[link]}
          </StatusPill>
        );
      },
    },
    {
      header: T.onApp,
      id: 'app',
      meta: { hideBelow: 'sm', nowrap: true },
      cell: ({ row }) => (onApp.has(row.original.key) ? T.yes : T.no),
    },
    {
      header: T.members,
      id: 'members',
      meta: { numeric: true },
      cell: ({ row }) => (
        <span className="tabular-nums">
          {row.original.members === null ? '—' : formatCount(row.original.members)}
        </span>
      ),
    },
    {
      header: () => <span className="sr-only">Action</span>,
      id: 'action',
      cell: ({ row }) => {
        const link = linkOf(row.original);
        if (link === 'linked') return null;
        return (
          <div className="flex justify-end">
            {link === 'renamed' && status.origin ? (
              <Button asChild size="sm" variant="ghost" iconEnd={<ArrowUpRight aria-hidden />}>
                <a
                  href={status.origin}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open Polaris ID"
                >
                  {T.open}
                </a>
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={onSetup}>
                {T.link}
              </Button>
            )}
          </div>
        );
      },
    },
  ];
}

/** Role groups with their Polaris ID name, link state, app access and members; custom groups count below. */
export function GroupsTab({ status, onSetup }: { status: Status; onSetup: () => void }) {
  const groups = useGroups();
  const items = groups.data?.items ?? [];
  const roles = useMemo(() => items.filter((g) => g.kind === 'role'), [items]);
  const cols = useMemo(() => columns(status, onSetup), [status, onSetup]);
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader title={T.title} />
        {groups.isError ? (
          <div className="p-4">
            <QueryFailed
              error={groups.error}
              subject="Groups"
              onRetry={() => groups.refetch()}
              compact
            />
          </div>
        ) : (
          <DataTable
            bare
            caption="Role groups"
            loading={groups.isPending}
            data={roles}
            getRowId={(g) => g.key}
            columns={cols}
            footer={<GroupsFooter custom={items.length - roles.length} />}
          />
        )}
      </Card>
      <SignInGroupsCard />
    </div>
  );
}
