import {
  Ban,
  Check,
  Crosshair,
  Eye,
  Globe,
  Info,
  OctagonX,
  PanelTop,
  ScanLine,
  Search,
  Server,
  TriangleAlert,
  UsersRound,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { z } from 'zod';
import type {
  IncidentComponentSchema,
  IncidentImpactSchema,
  IncidentStatusSchema,
} from '@/shared/contracts/status.ts';
import {
  INCIDENT_AUDIENCE,
  INCIDENT_PAGE,
  INCIDENT_STATE,
  INCIDENT_SURFACE,
} from '@/shared/copy/incidents.ts';
import { NOTICE_IMPACT, NOTICE_STATUS } from '@/shared/copy/notices.ts';
import type { IncidentSurfaces } from '@/shared/notices.ts';
import { Badge } from '@/web/ui/index.ts';
import { componentLabel, impactTone } from './labels.ts';

type Status = z.infer<typeof IncidentStatusSchema>;
type Impact = z.infer<typeof IncidentImpactSchema>;
type Component = z.infer<typeof IncidentComponentSchema>;
type Icon = ComponentType<{ 'aria-hidden'?: boolean }>;

const STATUS_ICON: Record<Status | 'withdrawn', Icon> = {
  investigating: Search,
  identified: Crosshair,
  monitoring: Eye,
  resolved: Check,
  withdrawn: Ban,
};
const STATUS_TONE = {
  investigating: 'info',
  identified: 'info',
  monitoring: 'info',
  resolved: 'success',
  withdrawn: 'neutral',
} as const;
const IMPACT_ICON: Record<Impact, Icon> = {
  notice: Info,
  degraded: TriangleAlert,
  outage: OctagonX,
};

/** A status, or `Withdrawn` for an incident taken back. */
export function StatusPill({ status }: { status: Status | 'withdrawn' }) {
  const Glyph = STATUS_ICON[status];
  return (
    <Badge tone={STATUS_TONE[status]}>
      <Glyph aria-hidden />
      {status === 'withdrawn' ? INCIDENT_STATE.withdrawn : NOTICE_STATUS[status]}
    </Badge>
  );
}

export function ImpactPill({ impact }: { impact: Impact }) {
  const Glyph = IMPACT_ICON[impact];
  return (
    <Badge tone={impactTone(impact)}>
      <Glyph aria-hidden />
      {NOTICE_IMPACT[impact]}
    </Badge>
  );
}

export function AudienceChip({
  audience,
  orgCount,
}: {
  audience: 'all' | 'orgs';
  orgCount: number;
}) {
  const Glyph = audience === 'all' ? Globe : UsersRound;
  return (
    <Badge>
      <Glyph aria-hidden />
      {audience === 'all' ? INCIDENT_AUDIENCE.all : INCIDENT_AUDIENCE.orgs(orgCount)}
    </Badge>
  );
}

/** `null` is the whole service. */
export function ComponentChip({ component }: { component: Component | null }) {
  return (
    <Badge>
      <Server aria-hidden />
      {componentLabel(component)}
    </Badge>
  );
}

const SURFACES = [
  ['publicPage', Globe],
  ['consoleBanner', PanelTop],
  ['scanners', ScanLine],
] as const;

/** Where the incident shows now, from `incidentSurfaces`. `None` when nowhere. */
export function SurfaceChips({
  surfaces,
  compact = false,
}: {
  surfaces: IncidentSurfaces;
  /** Icons only, named for assistive tech: table cells. */
  compact?: boolean;
}) {
  const on = SURFACES.filter(([key]) => surfaces[key]);
  if (on.length === 0) return <span className="text-fg-muted">{INCIDENT_PAGE.noSurfaces}</span>;
  return (
    <ul aria-label={INCIDENT_PAGE.shownOn} className="flex flex-wrap gap-1.5">
      {on.map(([key, Glyph]) => (
        <li key={key}>
          {compact ? (
            <span role="img" aria-label={INCIDENT_SURFACE[key]} title={INCIDENT_SURFACE[key]}>
              <Glyph aria-hidden />
            </span>
          ) : (
            <Badge>
              <Glyph aria-hidden />
              {INCIDENT_SURFACE[key]}
            </Badge>
          )}
        </li>
      ))}
    </ul>
  );
}
