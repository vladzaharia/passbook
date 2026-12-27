import { tenantCheck } from '../../platform/authority-cond.ts';
import type { KioskManagerProof } from './profile-manager-proof.ts';

/** One tuple keeps the staff and badge fence inside the check-in statement's bind budget. */
export function kioskStaffBinding(device: KioskManagerProof['device']) {
  return tenantCheck(
    'staff',
    `EXISTS(SELECT 1 FROM scanners scanner
    JOIN scan_staff staff ON staff.org_id={org} AND staff.id=scanner.staff_id
      AND staff.role='manager' AND staff.disabled_at IS NULL AND staff.auth_epoch=scanner.staff_auth_epoch
    WHERE scanner.org_id={org} AND scanner.mode={mode} AND scanner.id=?
      AND scanner.device_role='kiosk' AND scanner.staff_via='badge' AND scanner.staff_pin_kind='personal'
      AND json_array(scanner.staff_id,scanner.staff_since,scanner.staff_auth_epoch,scanner.staff_badge_id,
        scanner.staff_badge_credential_generation,scanner.staff_badge_lifecycle_generation)=?)`,
    [
      device.scannerId,
      JSON.stringify([
        device.staffId,
        device.staffSince,
        device.staffAuthEpoch,
        device.badgeId,
        device.badgeCredentialGeneration,
        device.badgeLifecycleGeneration,
      ]),
    ],
  );
}
