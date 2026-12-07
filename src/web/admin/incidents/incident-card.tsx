import { Link } from '@tanstack/react-router';
import { INCIDENT_PAGE } from '@/shared/copy/incidents.ts';
import { incidentSurfaces } from '@/shared/notices.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { cn } from '@/web/lib/cn.ts';
import { formatTime } from '@/web/lib/format.ts';
import { CARD_SURFACE } from '@/web/ui/card-base.tsx';
import { AudienceChip, ComponentChip, ImpactPill, StatusPill, SurfaceChips } from './pills.tsx';
import type { AdminIncident } from './queries.ts';

/** One open incident: the whole card is the link to its page. */
export function IncidentCard({ incident, now }: { incident: AdminIncident; now: number }) {
  const surfaces = incidentSurfaces(incident, now);
  const latest = incident.updates[0]?.body ?? incident.note;
  const anywhere = surfaces.publicPage || surfaces.consoleBanner || surfaces.scanners;
  return (
    <li
      className={cn(
        CARD_SURFACE,
        'relative flex flex-col gap-2 p-4 hover:bg-state-hover-tint focus-within:outline-2 focus-within:outline-accent',
        incident.impact === 'outage' && 'border-danger-border border-l-4 border-l-danger',
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill status={incident.status} />
        <ImpactPill impact={incident.impact} />
        <span className="ml-auto text-xs text-fg-muted max-sm:ml-0 max-sm:w-full">
          {INCIDENT_PAGE.updated(formatTime(incident.updatedAt, DEFAULT_TIME_ZONE))}
        </span>
      </div>
      <h3 className="text-base font-semibold text-fg-strong">
        <Link
          to="/admin/platform/incidents/$incidentId"
          params={{ incidentId: incident.id }}
          className="cursor-pointer outline-none after:absolute after:inset-0 after:rounded-lg"
        >
          {incident.title}
        </Link>
      </h3>
      <p className="text-sm">{latest}</p>
      <div className="flex flex-wrap items-center gap-2">
        <ComponentChip component={incident.component} />
        <AudienceChip audience={incident.audience} orgCount={incident.orgs.length} />
        {anywhere ? (
          <>
            <span className="px-1 text-xs text-fg-muted">{INCIDENT_PAGE.on}</span>
            <SurfaceChips surfaces={surfaces} />
          </>
        ) : null}
      </div>
    </li>
  );
}
