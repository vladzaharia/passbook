import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useMemo } from 'react';
import { INCIDENT_PAGE } from '@/shared/copy/incidents.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { formatDateTimeIn } from '@/web/lib/format.ts';
import { Button, PageHeader, SkeletonRows, StateView, useNow } from '@/web/ui/index.ts';
import { HistoryTable } from './history-table.tsx';
import { IncidentCard } from './incident-card.tsx';
import { joinPages, useIncidentPages, useOpenIncidents } from './queries.ts';
import { hasFilters, type IncidentSearch } from './search.ts';

export function IncidentsPage({
  search,
  onSearch,
}: {
  search: IncidentSearch;
  onSearch: (patch: Partial<IncidentSearch>) => void;
}) {
  const { query: open, rows: openRows, more: moreOpen } = useOpenIncidents();
  // Open ones already have their cards: History lists closed ones unless State says otherwise.
  const history = useIncidentPages({ ...search, state: search.state ?? 'closed' });
  // One reading of the clock per render keeps every row's "shown on" in step.
  const now = useNow(60_000);
  const historyRows = useMemo(() => joinPages(history.data), [history.data]);
  const filtered = hasFilters(search);
  const settled = !open.isPending && !history.isPending;
  const first =
    settled &&
    openRows.length === 0 &&
    historyRows.length === 0 &&
    !filtered &&
    !history.hasNextPage;
  const create = (
    <Button asChild iconStart={<Plus aria-hidden />}>
      <Link to="/admin/platform/incidents/new">{INCIDENT_PAGE.newIncident}</Link>
    </Button>
  );
  const lastResolved = historyRows.find((i) => i.resolvedAt !== null)?.resolvedAt ?? null;
  return (
    <>
      <PageHeader title={INCIDENT_PAGE.title} actions={create} />
      {first ? (
        <StateView state="empty" art={ENTITY.incident.art} title={INCIDENT_PAGE.firstTitle} />
      ) : (
        <div className="flex flex-col gap-8">
          {open.isPending ? (
            <SkeletonRows rows={2} label={INCIDENT_PAGE.loadingOpen} />
          ) : open.isError ? (
            <StateView
              size="inline"
              state="failed"
              alert
              title={errorMessage(open.error)}
              onRetry={() => void open.refetch()}
            />
          ) : openRows.length === 0 ? (
            <StateView
              state="empty"
              art={ENTITY.incident.art}
              title={INCIDENT_PAGE.clear}
              line={
                lastResolved
                  ? INCIDENT_PAGE.lastResolved(formatDateTimeIn(lastResolved, DEFAULT_TIME_ZONE))
                  : undefined
              }
            />
          ) : (
            <section aria-labelledby="incident-open" className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 id="incident-open" className="text-lg font-semibold text-fg-strong">
                  {INCIDENT_PAGE.open}
                </h2>
                <span className="text-xs text-fg-muted">
                  {INCIDENT_PAGE.openCount(openRows.length, moreOpen)}
                </span>
              </div>
              <ul className="flex flex-col gap-3">
                {openRows.map((i) => (
                  <IncidentCard key={i.id} incident={i} now={now} />
                ))}
              </ul>
            </section>
          )}
          <HistoryTable
            rows={historyRows}
            query={history}
            search={search}
            onSearch={onSearch}
            now={now}
          />
        </div>
      )}
    </>
  );
}
