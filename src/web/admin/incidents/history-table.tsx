import { useMemo } from 'react';
import { IncidentComponentSchema, IncidentImpactSchema } from '@/shared/contracts/status.ts';
import {
  INCIDENT_AUDIENCE,
  INCIDENT_COMPONENT_ALL,
  INCIDENT_PAGE,
  INCIDENT_STATE,
} from '@/shared/copy/incidents.ts';
import { NOTICE_COMPONENT, NOTICE_IMPACT } from '@/shared/copy/notices.ts';
import { incidentSurfaces } from '@/shared/notices.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { useDebouncedCommit } from '@/web/lib/debounce.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { formatDateTimeIn } from '@/web/lib/format.ts';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import {
  DataTable,
  FilterBar,
  FilteredEmpty,
  LoadMore,
  RowLink,
  StateView,
} from '@/web/ui/index.ts';
import { lastedLine } from './labels.ts';
import { AudienceChip, ComponentChip, ImpactPill, StatusPill, SurfaceChips } from './pills.tsx';
import type { AdminIncident, useIncidentPages } from './queries.ts';
import { hasFilters, type IncidentSearch } from './search.ts';

const ANY = '__any';
const all = { value: ANY, label: INCIDENT_PAGE.any } as const;

const STATE_OPTIONS = [
  all,
  ...Object.entries(INCIDENT_STATE).map(([value, label]) => ({ value, label })),
];
const IMPACT_OPTIONS = [
  all,
  ...IncidentImpactSchema.options.map((value) => ({ value, label: NOTICE_IMPACT[value] })),
];
const COMPONENT_OPTIONS = [
  all,
  { value: 'all', label: INCIDENT_COMPONENT_ALL },
  ...IncidentComponentSchema.options.map((value) => ({ value, label: NOTICE_COMPONENT[value] })),
];
const AUDIENCE_OPTIONS = [
  all,
  { value: 'all', label: INCIDENT_AUDIENCE.all },
  { value: 'orgs', label: INCIDENT_PAGE.organizations },
];

type Query = ReturnType<typeof useIncidentPages>;

export function HistoryTable({
  rows,
  query,
  search,
  onSearch,
  now,
}: {
  rows: readonly AdminIncident[];
  query: Query;
  search: IncidentSearch;
  onSearch: (patch: Partial<IncidentSearch>) => void;
  now: number;
}) {
  const [text, setText] = useDebouncedCommit(
    search.q ?? '',
    (next) => onSearch({ q: next.trim().slice(0, 80) || undefined }),
    300,
  );
  const clear = () =>
    onSearch({
      q: undefined,
      state: undefined,
      impact: undefined,
      component: undefined,
      audience: undefined,
    });
  const pick =
    <K extends keyof IncidentSearch>(key: K) =>
    (v: string) =>
      onSearch({ [key]: v === ANY ? undefined : v } as Partial<IncidentSearch>);
  const columns = useMemo<DataColumnDef<AdminIncident, never>[]>(
    () => [
      {
        id: 'impact',
        header: INCIDENT_PAGE.columns.impact,
        meta: { nowrap: true },
        cell: ({ row }) => <ImpactPill impact={row.original.impact} />,
      },
      {
        id: 'incident',
        header: INCIDENT_PAGE.columns.incident,
        meta: { grow: true },
        cell: ({ row }) => {
          const i = row.original;
          return (
            <div className="min-w-0 max-w-96 contain-inline-size">
              <RowLink
                to="/admin/platform/incidents/$incidentId"
                params={{ incidentId: i.id }}
                inactive={i.withdrawnAt !== null}
              >
                {i.title}
              </RowLink>
              <span className="block truncate text-xs text-fg-muted">
                {i.updates[0]?.body ?? i.note}
              </span>
            </div>
          );
        },
      },
      {
        id: 'status',
        header: INCIDENT_PAGE.columns.status,
        meta: { nowrap: true },
        cell: ({ row }) => (
          <StatusPill
            status={row.original.withdrawnAt !== null ? 'withdrawn' : row.original.status}
          />
        ),
      },
      {
        id: 'component',
        header: INCIDENT_PAGE.columns.component,
        meta: { nowrap: true, hideBelow: 'lg' },
        cell: ({ row }) => <ComponentChip component={row.original.component} />,
      },
      {
        id: 'audience',
        header: INCIDENT_PAGE.columns.audience,
        meta: { nowrap: true, hideBelow: 'lg' },
        cell: ({ row }) => (
          <AudienceChip audience={row.original.audience} orgCount={row.original.orgs.length} />
        ),
      },
      {
        id: 'updated',
        header: INCIDENT_PAGE.columns.updated,
        meta: { nowrap: true },
        cell: ({ row }) => {
          const i = row.original;
          return (
            <div>
              <div>{formatDateTimeIn(i.updatedAt, DEFAULT_TIME_ZONE)}</div>
              <div className="text-xs text-fg-muted">{lastedLine(i) ?? ''}</div>
            </div>
          );
        },
      },
      {
        id: 'shown',
        header: INCIDENT_PAGE.shownOn,
        meta: { hideBelow: 'md', stackHidden: true },
        cell: ({ row }) => <SurfaceChips compact surfaces={incidentSurfaces(row.original, now)} />,
      },
    ],
    [now],
  );
  return (
    <section aria-labelledby="incident-history" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="incident-history" className="text-lg font-semibold text-fg-strong">
          {INCIDENT_PAGE.history}
        </h2>
        <span className="text-xs text-fg-muted">{INCIDENT_PAGE.zone}</span>
      </div>
      {query.isError && rows.length === 0 ? (
        <StateView
          size="inline"
          state="failed"
          alert
          title={errorMessage(query.error)}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <DataTable
          caption={INCIDENT_PAGE.historyCaption}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={query.isPending}
          fetching={query.isFetching && !query.isFetchingNextPage}
          filtered={hasFilters(search)}
          toolbar={
            <FilterBar
              search={{
                value: text,
                placeholder: INCIDENT_PAGE.search,
                onChange: setText,
              }}
              filters={[
                {
                  id: 'state',
                  label: INCIDENT_PAGE.filters.state,
                  value: search.state ?? ANY,
                  defaultValue: ANY,
                  options: STATE_OPTIONS,
                  onChange: pick('state'),
                },
                {
                  id: 'impact',
                  label: INCIDENT_PAGE.filters.impact,
                  value: search.impact ?? ANY,
                  defaultValue: ANY,
                  options: IMPACT_OPTIONS,
                  onChange: pick('impact'),
                },
                {
                  id: 'component',
                  label: INCIDENT_PAGE.filters.component,
                  value: search.component ?? ANY,
                  defaultValue: ANY,
                  options: COMPONENT_OPTIONS,
                  onChange: pick('component'),
                },
                {
                  id: 'audience',
                  label: INCIDENT_PAGE.filters.audience,
                  value: search.audience ?? ANY,
                  defaultValue: ANY,
                  options: AUDIENCE_OPTIONS,
                  onChange: pick('audience'),
                },
              ]}
              onClear={clear}
            />
          }
          empty={
            <StateView
              size="inline"
              state="empty"
              art={ENTITY.incident.art}
              title={INCIDENT_PAGE.none}
            />
          }
          emptyFiltered={<FilteredEmpty inline entity="incident" onClear={clear} />}
          footer={
            <LoadMore
              query={query}
              shown={rows.length || undefined}
              noun={['incident', 'incidents']}
            />
          }
        />
      )}
    </section>
  );
}
