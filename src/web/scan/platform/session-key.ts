import type { ScanSession } from '../../../shared/contracts/scan-session.ts';

/** Who holds the device and how. Changing scope ends claims, including a pending private return. */
export const sessionKey = (s: ScanSession): string =>
  JSON.stringify([
    s.scanner?.orgId,
    s.scanner?.mode,
    s.scanner?.deviceRole,
    s.scanner?.id,
    s.scanner?.settings.flow,
    s.principal,
    s.state,
    s.staff?.id,
    s.staff?.role,
    s.workspace?.session.id,
    s.event?.id,
    s.counts.configRev,
    s.pausedBy,
  ]);
