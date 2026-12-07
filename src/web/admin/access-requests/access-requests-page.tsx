import { useMemo } from 'react';
import type { z } from 'zod';
import type { AccessRequestSummarySchema } from '@/shared/contracts/access-requests.ts';
import { SIZE_LABELS } from '@/shared/copy/access.ts';
import { ACCESS_REQUESTS_COPY as COPY } from '@/shared/copy/access-requests.ts';
import { useDebouncedCommit } from '@/web/lib/debounce.ts';
import { formatCount, formatDateTime } from '@/web/lib/format.ts';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import {
  DataTable,
  EntityAvatar,
  FilterBar,
  LoadMore,
  PageHeader,
  RowLink,
  SegmentedControl,
  StateView,
  StatusPill,
} from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { usePlanNames, useRequestList } from './api.ts';
import { planLabel } from './request-fields.tsx';
import type { AccessRequestsSearch, RequestState } from './search.ts';
import { STATE_TONE } from './state-tone.ts';

type Row = z.infer<typeof AccessRequestSummarySchema>;

const VIEWS: RequestState[] = ['pending', 'invited', 'done', 'declined', 'all'];

function columns(planNames: Map<string, string> | undefined): DataColumnDef<Row, never>[] {
  return [
    {
      header: 'Name',
      id: 'name',
      cell: ({ row }) => {
        const r = row.original;
        return (
          <div className="flex min-h-10 min-w-0 items-center gap-3">
            <EntityAvatar kind="user" id={r.id} name={r.name} />
            <div className="min-w-0">
              <RowLink to="/admin/platform/access-requests/$requestId" params={{ requestId: r.id }}>
                {r.name}
              </RowLink>
              <span className="block truncate text-xs text-fg-muted">{r.email}</span>
            </div>
          </div>
        );
      },
    },
    { header: 'Organization', id: 'org', cell: ({ row }) => row.original.orgName },
    {
      header: 'Plan',
      id: 'plan',
      meta: { nowrap: true, hideBelow: 'lg' },
      cell: ({ row }) => planLabel(row.original.plan, planNames),
    },
    {
      header: 'Size',
      id: 'size',
      meta: { nowrap: true, hideBelow: 'lg' },
      cell: ({ row }) => SIZE_LABELS[row.original.size],
    },
    {
      header: 'Submitted',
      id: 'submitted',
      meta: { nowrap: true },
      cell: ({ row }) => (
        <>
          {formatDateTime(row.original.lastSubmittedAt)}
          {row.original.submitCount > 1 ? (
            <span className="ml-1 text-fg-muted tabular-nums">
              ×{formatCount(row.original.submitCount)}
            </span>
          ) : null}
        </>
      ),
    },
    {
      header: 'State',
      id: 'state',
      cell: ({ row }) => (
        <StatusPill status={row.original.state} tone={STATE_TONE[row.original.state]}>
          {COPY.states[row.original.state]}
        </StatusPill>
      ),
    },
  ];
}

export function AccessRequestsPage({
  search,
  onSearch,
}: {
  search: AccessRequestsSearch;
  onSearch: (next: AccessRequestsSearch) => void;
}) {
  const [text, setText] = useDebouncedCommit(
    search.q ?? '',
    (next) => onSearch({ ...search, q: next.trim() || undefined }),
    300,
  );
  const state = search.state ?? 'pending';
  // The API takes searches of two characters or more.
  const q = search.q && search.q.length >= 2 ? search.q : undefined;
  const list = useRequestList(state, q);
  const planNames = usePlanNames();
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const cols = useMemo(() => columns(planNames.data), [planNames.data]);
  const filtered = Boolean(q);

  return (
    <>
      <PageHeader title="Access requests" />
      <SegmentedControl
        label="State"
        className="mb-4 self-start"
        value={state}
        onValueChange={(next) =>
          onSearch({
            ...search,
            state: next === 'pending' ? undefined : (next as RequestState),
          } as AccessRequestsSearch)
        }
        options={VIEWS.map((v) => ({ value: v, label: COPY.states[v] }))}
      />
      {list.isError && rows.length === 0 ? (
        <QueryFailed error={list.error} subject="Access requests" onRetry={() => list.refetch()} />
      ) : (
        <DataTable
          caption="Access requests"
          loading={list.isPending}
          fetching={list.isFetching && !list.isFetchingNextPage}
          data={rows}
          getRowId={(r) => r.id}
          filtered={filtered}
          toolbar={
            <FilterBar
              search={{ value: text, onChange: setText, placeholder: 'Search requests' }}
              filters={[]}
              onClear={() => {
                setText('');
                onSearch({ state: search.state });
              }}
            />
          }
          emptyFiltered={<StateView art="people" state="filtered" title={COPY.emptySearch} />}
          empty={
            <StateView
              art="people"
              title={
                state === 'pending'
                  ? COPY.emptyPending
                  : state === 'all'
                    ? COPY.emptyAll
                    : `No ${COPY.states[state].toLowerCase()} requests`
              }
            />
          }
          footer={<LoadMore query={list} shown={rows.length} noun={['request', 'requests']} />}
          columns={cols}
        />
      )}
    </>
  );
}
