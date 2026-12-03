import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getBadgePin } from './repo-badge-pin.ts';
import { releaseBadgePinAttempt, reserveBadgePinAttempt } from './repo-badge-pin-counters.ts';
import { badgePinMatches } from './staff-pin-hash.ts';

/**
 * Checks the Manager's personal PIN for an override on the requester's device, on the D16 counters: an
 * attempt is taken before the check and given back only for a right PIN.
 */
export async function verifyOverridePin(
  ctx: ServiceContext,
  subject: { orgId: string; scannerId: string; staffId: string },
  pin: string,
): Promise<void> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const taken = await reserveBadgePinAttempt(db, subject, now);
  if (!taken.reserved) {
    ctx.log.warn('scan.override_pin_locked', { orgId: subject.orgId, code: 'PIN_LOCKED' });
    throw new AppError('PIN_LOCKED', 429, 'Too many tries. Try again later.', {
      issues: [{ path: 'retryAfterSec', message: String(Math.ceil(taken.retryAfterMs / 1000)) }],
    });
  }
  const stored = await getBadgePin(db, subject.orgId, subject.staffId);
  if (!stored?.hash || !(await badgePinMatches(ctx.env, subject.staffId, pin, stored.hash)))
    throw new AppError('PIN_INVALID', 400, 'Wrong PIN. Try again later.');
  await releaseBadgePinAttempt(db, subject, now);
}
