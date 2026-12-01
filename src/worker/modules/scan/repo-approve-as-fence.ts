import type { Check } from '../../platform/authority-checks.ts';
import { condCheck, exists, tenantCheck } from '../../platform/authority-cond.ts';
import type { ScanActor } from './guard.ts';
import { APPROVAL_HOUR_MS, APPROVALS_PER_HOUR } from './repo-approvers.ts';
import { APPROVED } from './repo-help-transition.ts';
import { STAFF_IDLE_MS, STAFF_MAX_MS } from './staff-limits.ts';

/**
 * What Approve as re-checks inside the commit: neither the tapper nor the named person is past the
 * hourly cap (the count is of earlier scans: this one is not written yet), the named person is still
 * signed in on a device, and the org is still on `never`. A refusal is `SCAN_STAFF_CHANGED` or
 * `SCAN_CONFIG_CHANGED`; the caller re-reads Approve as to answer a cap refusal as itself.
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
    tenantCheck(
      'staff',
      `EXISTS (SELECT 1 FROM scanners d, scan_staff s WHERE d.org_id = {org} AND d.mode = {mode}
           AND s.org_id = {org} AND s.id = d.staff_id AND d.staff_id = ? AND d.revoked_at IS NULL
           AND s.disabled_at IS NULL AND d.staff_auth_epoch = s.auth_epoch
           AND ? - COALESCE(d.staff_seen_at, 0) <= ?
           AND ? <= COALESCE(d.staff_until, COALESCE(d.staff_since, 0) + ?))`,
      [namedId, now, STAFF_IDLE_MS, now, STAFF_MAX_MS],
    ),
    condCheck(
      'config',
      exists('settings', { key: 'scan.approvalPin', value: JSON.stringify('never') }),
    ),
  ];
}
