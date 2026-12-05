import type { z } from 'zod';
import {
  type IncidentComponentSchema,
  type IncidentImpactSchema,
  SCANNER_NOTICE_RULE,
} from './contracts/status.ts';

type Component = z.infer<typeof IncidentComponentSchema> | null;
type Impact = z.infer<typeof IncidentImpactSchema>;

/** How long a resolved platform-wide incident stays on the public page. */
export const PUBLIC_RESOLVED_DAYS = 14;
/** How long the console banner keeps a resolved incident. */
export const BANNER_RESOLVED_HOURS = 24;
const DAY = 86_400_000;
const HOUR = 3_600_000;

export interface IncidentSurfaceInput {
  audience: 'all' | 'orgs';
  component: Component;
  impact: Impact;
  resolvedAt: number | null;
  withdrawnAt: number | null;
}

export interface IncidentSurfaces {
  /** The public status page and its JSON. */
  publicPage: boolean;
  /** The console banner, for everyone or for the named organizations. */
  consoleBanner: boolean;
  /** Door scanners. */
  scanners: boolean;
  /** People can close the banner. An open outage stays. */
  dismissible: boolean;
}

/** A note affects scanning on `scanning` at any impact, or on the whole service or `api` at degraded or outage. */
export function affectsScanning(component: Component, impact: Impact): boolean {
  if ((SCANNER_NOTICE_RULE.anyImpact as readonly Component[]).includes(component)) return true;
  return (
    (SCANNER_NOTICE_RULE.seriousOnly as readonly Component[]).includes(component) &&
    impact !== 'notice'
  );
}

/**
 * Where an incident shows right now: eligible for, not guaranteed. The readers cap their lists (20 public, 20 org,
 * 3 scanner) and the banner shows one notice at a time. One rule for the list,
 * the detail page, the wizard review and the tests.
 */
export function incidentSurfaces(n: IncidentSurfaceInput, now: number): IncidentSurfaces {
  if (n.withdrawnAt !== null)
    return { publicPage: false, consoleBanner: false, scanners: false, dismissible: false };
  const open = n.resolvedAt === null;
  const since = n.resolvedAt === null ? 0 : now - n.resolvedAt;
  return {
    publicPage: n.audience === 'all' && (open || since <= PUBLIC_RESOLVED_DAYS * DAY),
    consoleBanner: open || since < BANNER_RESOLVED_HOURS * HOUR,
    scanners: open && affectsScanning(n.component, n.impact),
    dismissible: !(open && n.impact === 'outage'),
  };
}
