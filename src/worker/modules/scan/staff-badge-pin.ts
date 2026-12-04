import { macKeyVersion, macPreviousVersion } from '../../platform/crypto.ts';
import { AppError } from '../../platform/errors.ts';
import { safeEqual } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getBadgePin } from './repo-badge-pin.ts';
import { releaseBadgePinAttempt, reserveBadgePinAttempt } from './repo-badge-pin-counters.ts';
import { hashBadgePin } from './staff-pin-hash.ts';

/** A personal badge PIN the server verified; `rehash` is set when it matched an older MAC root. */
export interface VerifiedBadgePin {
  /** `from` is the hash that was verified: the rewrite lands only while it is still the stored one. */
  rehash: { hash: string; macVersion: number; from: string } | null;
}

const WRONG = 'Wrong PIN. Try again later.';

/**
 * Checks a personal badge PIN on the D16 counters: an attempt is taken before the check (parallel
 * guesses cannot pass the caps) and given back only for a right PIN. A PIN under the previous MAC root
 * verifies and returns its hash on the current root, for the caller's grant (same `badge_pin_set_at`).
 */
export async function verifyBadgePin(
  ctx: ServiceContext,
  subject: { orgId: string; scannerId: string; staffId: string },
  pin: string,
): Promise<VerifiedBadgePin> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const taken = await reserveBadgePinAttempt(db, subject, now);
  if (!taken.reserved) {
    ctx.log.warn('scan.badge_pin_locked', { orgId: subject.orgId, code: 'PIN_LOCKED' });
    throw new AppError('PIN_LOCKED', 429, 'Too many tries. Try again later.', {
      issues: [{ path: 'retryAfterSec', message: String(Math.ceil(taken.retryAfterMs / 1000)) }],
    });
  }
  const stored = await getBadgePin(db, subject.orgId, subject.staffId);
  if (!stored?.hash) throw new AppError('PIN_INVALID', 400, WRONG);
  const current = await hashBadgePin(ctx.env, subject.staffId, pin);
  let rehash: VerifiedBadgePin['rehash'] = null;
  if (await safeEqual(current, stored.hash)) {
    // Right PIN: the attempt goes back.
  } else {
    const previous = macPreviousVersion(ctx.env);
    const old =
      previous === null ? '' : await hashBadgePin(ctx.env, subject.staffId, pin, previous);
    if (previous === null || !(await safeEqual(old, stored.hash)))
      throw new AppError('PIN_INVALID', 400, WRONG);
    rehash = { hash: current, macVersion: macKeyVersion(ctx.env), from: stored.hash };
  }
  await releaseBadgePinAttempt(db, subject, now);
  return { rehash };
}
