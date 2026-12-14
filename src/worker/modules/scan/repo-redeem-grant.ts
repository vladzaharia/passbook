import type { Grant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { adminStands } from './repo-redeem-admin.ts';
import { staffUsableAs } from './staff-usable.ts';

/** An approved help request being spent by the scan that carries it. */
export interface ScanRedeem {
  requestId: string;
  requesterScannerId: string;
  requestHash: string;
  passId: string;
  /** The role the request asked for: a Manager's, or a Desk person's or better. */
  needs: 'manager' | 'desk';
  /** The approver was an admin joined to a device: their membership is re-proved at commit. */
  admin?: { membershipId: string; userAccessRevision: number; orgAccessRevision: number };
  /** The scan that spends it. */
  scanId: string;
  /** A group undo's earlier members check the grant and leave it for the last one to spend. */
  keep?: boolean;
}

/**
 * The grant of a remote approval, still whole at commit: approved, in time, the requester's own device and
 * action, its approver still the person and role that decided (an `auth_epoch` bump voids it), on a device
 * still paired. A sign-out after the decision does not.
 */
export const redeemCheck = (
  orgId: string,
  mode: string,
  approver: { id: string; authEpoch: number },
  r: ScanRedeem,
  now: number,
): Check => ({
  reason: 'staff',
  ok: (b) => `EXISTS (SELECT 1 FROM scan_help_requests h
    JOIN scanners d ON d.id = h.decided_by_scanner_id AND d.org_id = h.org_id
    WHERE h.id = ${b.bind(r.requestId)} AND h.org_id = ${b.bind(orgId)} AND h.mode = ${b.bind(mode)}
      AND h.state = 'approved'
      AND h.requester_scanner_id = ${b.bind(r.requesterScannerId)}
      AND h.request_hash = ${b.bind(r.requestHash)} AND h.pass_id = ${b.bind(r.passId)} AND h.needs = ${b.bind(r.needs)}
      AND h.grant_expires_at > ${b.bind(now)}
      AND ${
        r.admin
          ? adminStands(b, r.admin, r.needs)
          : `h.decided_by_user_id IS NULL AND EXISTS (SELECT 1 FROM scan_staff s
          WHERE s.id = h.decided_by_staff_id AND s.org_id = h.org_id
          AND s.id = ${b.bind(approver.id)} AND s.disabled_at IS NULL AND ${staffUsableAs('h.mode', 's', 'h.requester_scanner_id')}
          AND s.auth_epoch = h.decided_auth_epoch AND s.auth_epoch = ${b.bind(approver.authEpoch)}
          AND (s.role = 'manager' OR (h.needs = 'desk' AND s.role = 'desk')))`
      }
      AND d.revoked_at IS NULL AND d.token_hash IS NOT NULL
      AND EXISTS (SELECT 1 FROM scanning_devices sd WHERE sd.scanner_id = h.requester_scanner_id
        AND sd.session_id = h.session_id AND sd.org_id = h.org_id AND sd.mode = h.mode))`,
});

/** The grant is spent in the scan's own batch: a second redemption finds it `used` and the whole batch refuses. */
export const spendRedeem = (g: Grant, r: ScanRedeem, now: number) =>
  g.spendHelpGrant({ requestId: r.requestId, scanId: r.scanId, passId: r.passId, now });
