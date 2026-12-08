import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';

export function customerBrandingOf(session: ScanSession) {
  return {
    name: session.scanner?.orgName ?? session.admin?.orgs[0]?.name ?? 'PassBook',
    accent: session.branding?.accent ?? null,
    logoSha: session.branding?.logo?.sha ?? null,
  };
}

/** The org's zone for the customer display: the scanner's, else the default; never UTC. */
export const customerZoneOf = (session: ScanSession) =>
  session.scanner?.timeZone ?? DEFAULT_TIME_ZONE;

export const customerSoundOf = (session: ScanSession) => session.scanner?.settings.sound === true;
