import { Link } from '@tanstack/react-router';
import { ArrowUpRight, TriangleAlert } from 'lucide-react';
import { INCIDENT_PAGE } from '@/shared/copy/incidents.ts';
import { useIncidentPages } from '../incidents/queries.ts';

const OPEN = { state: 'open' } as const;

/** One line under the Summary while something is open; nothing at all otherwise. */
export function OpenIncidentsLine() {
  const open = useIncidentPages(OPEN);
  const count = open.data?.pages.flatMap((p) => p.items).length ?? 0;
  if (count === 0) return null;
  return (
    <section
      aria-label="Open incidents"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-info-border bg-info-subtle px-4 py-3 text-sm"
    >
      <TriangleAlert aria-hidden className="size-4 shrink-0 text-info" />
      <span className="font-semibold text-fg-strong">{INCIDENT_PAGE.statusLine(count)}</span>
      <Link
        to="/admin/platform/incidents"
        className="ml-auto inline-flex min-h-6 cursor-pointer items-center gap-1 font-medium text-fg-strong underline underline-offset-2 hover:text-accent-fg"
      >
        {INCIDENT_PAGE.view}
        <ArrowUpRight aria-hidden className="size-3.5" />
      </Link>
    </section>
  );
}
