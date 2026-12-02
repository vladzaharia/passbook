import type { z } from 'zod';
import type { SetBadgePinSchema } from '../../../shared/contracts/scan-badges.ts';
import { SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { STEP_UP_SECONDS } from '../../../shared/sign-in.ts';
import { grant } from '../../platform/authority.ts';
import { HOLDER_BADGE_PIN_PURPOSE } from '../../platform/authority-pin.ts';
import { macKeyVersion } from '../../platform/crypto.ts';
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { addBadgePinSet } from '../scan/repo-badge-pin.ts';
import {
  type BadgePinSubject,
  releaseBadgePinAttempt,
  reserveBadgePinAttempt,
} from '../scan/repo-badge-pin-counters.ts';
import { mailBadgeNotice } from '../scan/staff-badge-notice.ts';
import { badgePinMatches, hashBadgePin, pinMatches } from '../scan/staff-pin-hash.ts';
import { ownedBadge } from './repo-badge-pin.ts';

/** Portal attempts share one pseudo device so they cannot dodge the per-device cap by session. */
const PORTAL_DEVICE = 'portal';

/**
 * Sets or changes the caller's personal badge PIN. The caller proves the current one (the staff PIN
 * while none is set); a first set also needs a recent sign-in. Misses are counted before the check.
 * The write is the holder grant of the pass that carries the badge; a trigger moves the person's
 * epoch, which ends their scanner sign-ins.
 */
export async function setMyBadgePin(
  ctx: ServiceContext,
  session: { userId: string; sessionId: string; authTime?: number | null },
  staffId: string,
  input: z.infer<typeof SetBadgePinSchema>,
): Promise<{ ok: true }> {
  const { env } = ctx;
  const now = ctx.clock.now();
  const badge = await ownedBadge(env.DB, session.userId, staffId, session.sessionId);
  if (!badge) throw new NotFoundError('Badge not found.', 'BADGE_NOT_FOUND');
  const first = badge.badgePinHash === null;
  const signedAt = session.authTime ?? badge.sessionAt;
  if (first && (signedAt == null || now - signedAt > STEP_UP_SECONDS * 1000))
    throw new ForbiddenError('Sign in again to set a PIN.', 'STEP_UP_REQUIRED');
  const subject: BadgePinSubject = { orgId: badge.orgId, scannerId: PORTAL_DEVICE, staffId };
  const reserved = await reserveBadgePinAttempt(env.DB, subject, now);
  if (!reserved.reserved)
    throw new AppError('PIN_LOCKED', 429, 'Too many wrong PINs. Try again later.', {
      headers: { 'retry-after': String(Math.max(1, Math.ceil(reserved.retryAfterMs / 1000))) },
    });
  const right = first
    ? await pinMatches(env, staffId, input.current, badge.staffPinHash)
    : await badgePinMatches(env, staffId, input.current, badge.badgePinHash as string);
  if (!right) throw new ForbiddenError('That PIN is not right.', 'PIN_INVALID');
  await releaseBadgePinAttempt(env.DB, subject, now);
  if (await pinMatches(env, staffId, input.pin, badge.staffPinHash))
    throw new BadRequestError(SCAN_BADGE_COPY.pinWeak, 'PIN_WEAK');
  const hash = await hashBadgePin(env, staffId, input.pin);
  const g = grant(ctx, {
    purpose: HOLDER_BADGE_PIN_PURPOSE,
    principal: {
      kind: 'holder',
      passId: badge.passId,
      proof: { via: 'session', userId: session.userId, sessionIdHash: session.sessionId },
    },
    tables: ['scan_staff'],
  });
  addBadgePinSet(g, { staffId, hash, macVersion: macKeyVersion(env), now });
  grantedAudit(g, ctx, {
    orgId: badge.orgId,
    actorType: 'user',
    actorId: session.userId,
    action: 'scan_staff.badge_pin_set',
    targetType: 'scan_staff',
    targetId: staffId,
    detail: { first },
  });
  await g.commit();
  await mailBadgeNotice(ctx, {
    orgId: badge.orgId,
    mode: badge.mode,
    kind: 'pin_set',
    staffName: badge.staffName,
    passIds: [badge.passId],
    admins: first || badge.role === 'manager',
  });
  return { ok: true };
}
