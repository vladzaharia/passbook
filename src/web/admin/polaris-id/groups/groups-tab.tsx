import { ArrowUpRight } from 'lucide-react';
import { useMemo } from 'react';
import type { Group } from '@/shared/contracts/idp-access.ts';
import { GROUPS_TAB as T } from '@/shared/copy/idp-page.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { formatCount } from '@/web/lib/format.ts';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import { Button, Card, CardHeader, DataTable, StateView, StatusPill } from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { groupLabel } from '../../platform/groups/group-ui.tsx';
import { useGroups } from '../../platform/groups/queries.ts';
import { useSettings } from '../../settings/queries.ts';
import type { Status } from '../states.tsx';
import { AdminMembersCard } from './admin-members-card.tsx';
import { GroupsFooter } from './groups-footer.tsx';
import { protectedRows, type Row } from './protected-rows.ts';
import { SignInGroupsCard } from './sign-in-groups.tsx';
import { UsersMembersCard } from './users-members-card.tsx';

type Link = 'linked' | 'notLinked' | 'renamed';
const linkOf = (g: Group): Link =>
  g.flags.includes('group_name_mismatch')
    ? 'renamed'
    : g.flags.includes('group_not_found')
      ? 'notLinked'
      : 'linked';
const TONE = { linked: 'success', notLinked: 'neutral', renamed: 'warning' } as const;

function columns(status: Status, onSetup: () => void): DataColumnDef<Row, never>[] {
  const onApp = new Set(status.client?.allowedRoles ?? []);
  return [
    {
      header: T.group,
      id: 'group',
      cell: ({ row }) => {
        const r = row.original;
        return (
          <div className="min-w-0">
            <span className="text-fg-strong">{r.protected ? r.label : groupLabel(r.group)}</span>
            <code className="block truncate font-mono text-xs text-fg-muted">
              {r.protected ? r.name : r.group.name}
            </code>
          </div>
        );
      },
    },
    {
      header: T.linked,
      id: 'linked',
      cell: ({ row }) => {
        const r = row.original;
        if (r.protected) return <span className="text-fg-muted">{T.notManaged}</span>;
        const link = linkOf(r.group);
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
      cell: ({ row }) => {
        const r = row.original;
        return r.protected ? '—' : onApp.has(r.group.key) ? T.yes : T.no;
      },
    },
    {
      header: T.members,
      id: 'members',
      meta: { numeric: true },
      cell: ({ row }) => {
        const members = row.original.protected ? null : row.original.group.members;
        return (
          <span className="tabular-nums">{members === null ? '—' : formatCount(members)}</span>
        );
      },
    },
    {
      header: () => <span className="sr-only">Action</span>,
      id: 'action',
      cell: ({ row }) => {
        const r = row.original;
        if (r.protected) return null;
        const link = linkOf(r.group);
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
  const settings = useSettings('platform');
  const rows = useMemo<Row[]>(
    () => [
      ...roles.map((group): Row => ({ protected: false, group })),
      ...protectedRows(settings.data?.oidc),
    ],
    [roles, settings.data],
  );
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
            data={rows}
            getRowId={(r) => (r.protected ? r.name : r.group.key)}
            empty={<StateView size="panel" art={ENTITY.group.art} title={T.none} />}
            columns={cols}
            footer={<GroupsFooter custom={items.length - roles.length} />}
          />
        )}
      </Card>
      <AdminMembersCard />
      <UsersMembersCard />
      <SignInGroupsCard />
    </div>
  );
}
