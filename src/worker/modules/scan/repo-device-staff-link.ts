import { grant } from '../../platform/authority.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { isNotNull, lte } from '../../platform/authority-expr.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type ScannerRow, scannerEpochsOf } from './repo-device.ts';

/**
 * Restart the clocks of a staff-link binding that is otherwise intact: the person is still linked,
 * enabled, at the epoch the join recorded, and has not changed their PIN since. The link, the epoch
 * and the device's own credential end it; idle time and the 12 hour cap do not. Any other binding, or
 * one a check refuses, is left to expire as before. Never moves the PIN proof (`staff_confirmed_at`):
 * a step-up still needs its own gesture.
 */
export async function renewLinkBinding(ctx: ServiceContext, scanner: ScannerRow): Promise<boolean> {
  if (scanner.staffVia !== 'link' || scanner.staffId === null || scanner.staffSince === null)
    return false;
  const now = ctx.clock.now();
  const binding = {
    id: scanner.id,
    staff_id: scanner.staffId,
    staff_via: 'link',
    staff_since: scanner.staffSince,
    staff_auth_epoch: scanner.staffAuthEpoch,
    revoked_at: null,
  };
  const g = grant(ctx, {
    purpose: 'org_mode.scan.staff.renew',
    principal: {
      kind: 'scanner',
      scannerId: scanner.id,
      credentialEpoch: scannerEpochsOf(scanner).credential,
    },
    checks: [
      exactlyOne(
        'scan_staff',
        {
          id: scanner.staffId,
          auth_epoch: scanner.staffAuthEpoch,
          disabled_at: null,
          user_id: isNotNull(),
          pin_set_at: lte(scanner.staffSince),
        },
        undefined,
        'staff',
      ),
      exactlyOne('scanners', binding, undefined, 'staff'),
    ],
    target: scanner.id,
  });
  g.update('scanners', {
    set: { staff_seen_at: now, staff_since: now },
    where: binding,
    returning: ['id'],
  });
  try {
    const results = await g.commit();
    if (results.at(-1)?.results.length !== 1) return false;
  } catch (error) {
    if (!(error instanceof AppError) || error.status >= 500) throw error;
    ctx.log.info('scan.staff_renew_refused', { scannerId: scanner.id, code: error.code });
    return false;
  }
  scanner.staffSeenAt = now;
  scanner.staffSince = now;
  return true;
}
