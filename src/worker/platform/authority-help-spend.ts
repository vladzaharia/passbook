// Spending an approved help request in a scan's batch. `scan_help_requests` triggers write the guarded
// `event_feed`, so no part may write it; this is its one grant write (approved to used fires no emitter).
import { MARKERS } from './authority-include.ts';
import type { GrantScope } from './authority-principal.ts';
import { type BuiltStatement, override } from './authority-statements.ts';
import type { SqlValue } from './db.ts';

export interface HelpSpend {
  requestId: string;
  /** The scan that spends it. */
  scanId: string;
  passId: string;
  now: number;
}

/**
 * Sets the request `used` only while it is still `approved`, in the grant's org and mode, for a pass of that
 * tenant, and while the grant row exists. A second spend matches no row; the redeem check refuses its batch.
 */
export function buildHelpSpend(
  grantId: string,
  scope: GrantScope,
  s: HelpSpend,
  pin?: string,
): BuiltStatement {
  if (scope !== 'org_mode') throw override('Spending a help grant needs an org_mode grant.');
  if (pin !== undefined) throw override('A holder grant does not spend help grants.');
  const g = grantId;
  const params: SqlValue[] = [s.scanId, s.now, s.requestId, g, g, g, g, s.passId, g];
  const sql = `UPDATE scan_help_requests SET state = 'used', used_scan_id = ?, used_at = ?, version = version + 1
     WHERE id = ? AND org_id = ${MARKERS.org} AND mode = ${MARKERS.mode} AND state = 'approved'
       AND pass_id IN (SELECT p.id FROM passes p WHERE p.org_id = ${MARKERS.org} AND p.mode = ${MARKERS.mode} AND p.id = ?)
       AND ${MARKERS.grant}`;
  return { sql, params };
}
