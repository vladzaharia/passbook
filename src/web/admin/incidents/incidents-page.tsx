import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useMemo } from 'react';
import { INCIDENT_PAGE } from '@/shared/copy/incidents.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { formatDateTime } from '@/web/lib/format.ts';
import { Button, PageHeader, SkeletonRows, StateView } from '@/web/ui/index.ts';
import { HistoryTable } from './history-table.tsx';
import { IncidentCard } from './incident-card.tsx';
import { type AdminIncident, useIncidentPages } from './queries.ts';
import { hasFilters, type IncidentSearch } from './search.ts';

const isOpen = (i: AdminIncident) => i.resolvedAt === null && i.withdrawnAt === null;

export function IncidentsPage({
  search,
  onSearch,
}: {
  search: IncidentSearch;
  onSearch: (patch: Partial<IncidentSearch>) => void;
}) {
  const open = useIncidentPages({ state: 'open' });
  const history = useIncidentPages(search);
  // One reading of the clock per render keeps every row's "shown on" in step.
  const now = useMemo(() => Date.now(), []);
  const openRows = useMemo(() => open.data?.pages.flatMap((p) => p.items) ?? [], [open.data]);
  // Open ones already have their cards: History lists them only when asked for by State.
  const historyRows = useMemo(
    () =>
      (history.data?.pages.flatMap((p) => p.items) ?? []).filter(
        (i) => search.state === 'open' || !isOpen(i),
      ),
    [history.data, search.state],
  );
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
            <SkeletonRows rows={2} label="Loading open incidents" />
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
                lastResolved ? `Last incident resolved ${formatDateTime(lastResolved)}` : undefined
              }
            />
          ) : (
            <section aria-labelledby="incident-open" className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 id="incident-open" className="text-lg font-semibold text-fg-strong">
                  {INCIDENT_PAGE.open}
                </h2>
                <span className="text-xs text-fg-muted">
                  {INCIDENT_PAGE.openCount(openRows.length)}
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
