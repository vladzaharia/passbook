import type { Check } from '../../platform/authority-checks.ts';
import { condCheck, exists, tenantCheck } from '../../platform/authority-cond.ts';
import type { ScanActor } from './guard.ts';
import { APPROVAL_HOUR_MS, APPROVALS_PER_HOUR } from './repo-approvers.ts';
import { APPROVED } from './repo-help-transition.ts';

/**
 * What Approve as re-checks inside the commit: neither the tapper nor the named person is past the
 * hourly cap (the count includes this scan once it lands), and the named person is still signed in
 * on a device. A refusal is `SCAN_STAFF_CHANGED`; the retry meets the cap check in front of the grant.
 */
export function approveAsFences(actor: ScanActor, namedId: string, now: number): Check[] {
  const since = now - APPROVAL_HOUR_MS;
  const capFor = (id: string) =>
    tenantCheck(
      'staff',
      `(SELECT COUNT(*) FROM scan_help_requests h WHERE h.org_id={org} AND h.mode={mode} AND h.decided_at>? AND ${APPROVED}
         AND h.decided_by_staff_id=?)
       + (SELECT COUNT(*) FROM scans sc WHERE sc.org_id={org} AND sc.mode={mode} AND sc.at>? AND sc.state='done'
         AND sc.approved_for IS NOT NULL AND (sc.approved_for=? OR sc.approved_by=?)) < ?`,
      [since, id, since, id, id, APPROVALS_PER_HOUR],
    );
  return [
    ...(actor.staff ? [capFor(actor.staff.id)] : []),
    capFor(namedId),
    condCheck('staff', exists('scanners', { staff_id: namedId, revoked_at: null })),
  ];
}
