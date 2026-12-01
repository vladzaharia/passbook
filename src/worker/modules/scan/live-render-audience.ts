import type { ScanLiveRow } from '../../../shared/contracts/scan-setups.ts';
import { audienceOf } from '../../../shared/scan-defaults.ts';
import { isMonitorRole } from '../../../shared/scan-roles.ts';
import type { LiveRecipient } from './live-auth.ts';

/** The device's own effective settings decide; a session's value is never read here. */
export const isPublicMonitor = (recipient: LiveRecipient) =>
  isMonitorRole(recipient.actor.scanner?.deviceRole) &&
  audienceOf(recipient.actor.settings) === 'public';

/**
 * A public Monitor shows arrivals and counts only: no held, refused, ready or undo row, and no
 * holder, photo, pass, reason, cause, resolver or override handle on any row. Null drops the row.
 */
export function publicMonitorRow(row: ScanLiveRow): ScanLiveRow | null {
  if (row.kind !== 'ok') return null;
  const {
    reason: _reason,
    resolvedBy: _resolvedBy,
    scanId: _scanId,
    overrideOf: _overrideOf,
    outCause: _outCause,
    ...rest
  } = row;
  return { ...rest, holder: null, photoUrl: null, passId: null };
}
