import type { z } from 'zod';
import type { IncidentComponentSchema, IncidentImpactSchema } from '@/shared/contracts/status.ts';
import { INCIDENT_COMPONENT_ALL, INCIDENT_PAGE } from '@/shared/copy/incidents.ts';
import { NOTICE_COMPONENT } from '@/shared/copy/notices.ts';
import { formatStay } from '@/web/lib/format.ts';

type Component = z.infer<typeof IncidentComponentSchema> | null;
type Impact = z.infer<typeof IncidentImpactSchema>;

export const componentLabel = (c: Component) => (c ? NOTICE_COMPONENT[c] : INCIDENT_COMPONENT_ALL);

export const IMPACT_TONE = { notice: 'info', degraded: 'warning', outage: 'danger' } as const;
export const impactTone = (i: Impact) => IMPACT_TONE[i];

/** `Lasted 2 h 10 min`, `Withdrawn`, or nothing while it is open. */
export function lastedLine(i: {
  startedAt: number;
  resolvedAt: number | null;
  withdrawnAt: number | null;
}): string | null {
  if (i.withdrawnAt !== null) return INCIDENT_PAGE.withdrawn;
  return i.resolvedAt === null
    ? null
    : INCIDENT_PAGE.lasted(formatStay(i.resolvedAt - i.startedAt));
}
