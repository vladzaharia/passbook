import type { z } from 'zod';
import type { SetBadgePinSchema } from '../../../shared/contracts/scan-badges.ts';
import { BADGE_SETUP_COPY, SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { grant } from '../../platform/authority.ts';
import { HOLDER_BADGE_PIN_PURPOSE } from '../../platform/authority-pin.ts';
import { macKeyVersion } from '../../platform/crypto.ts';
import {
  AppError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { addBadgePinSet } from '../scan/repo-badge-pin.ts';
import { mailBadgeNotice } from '../scan/staff-badge-notice.ts';
import { badgePinMatches, hashBadgePin, pinMatches } from '../scan/staff-pin-hash.ts';
import { badgePinWrite, ownedBadge } from './repo-badge-pin.ts';
import { setFirstBadgePin } from './service-badge-first-set.ts';
import {
  type PortalPinSubject,
  releasePortalPinAttempt,
  reservePortalPinAttempt,
} from './repo-portal-pin-counters.ts';

/**
 * Sets or changes the caller's personal badge PIN. A first set takes the setup code
 * (`setFirstBadgePin`); a change proves the current personal PIN. Misses are counted before the check.
 * The write is the holder grant of the pass that carries the badge; a trigger moves the person's
 * epoch, which ends their scanner sign-ins.
 */
export async function setMyBadgePin(
  ctx: ServiceContext,
  session: { userId: string; sessionId: string; authTime?: number | null },
  staffId: string,
  input: z.infer<typeof SetBadgePinSchema>,
): Promise<{ ok: true; dryRun?: true }> {
  if ('setupCode' in input) return setFirstBadgePin(ctx, session, staffId, input);
  const { env } = ctx;
  const now = ctx.clock.now();
  const badge = await ownedBadge(env.DB, session.userId, staffId, session.sessionId);
  if (!badge) throw new NotFoundError('Badge not found.', 'BADGE_NOT_FOUND');
  // One PIN per person, Live only; a Test badge verifies nothing Live (BO8 adds the dry run).
  if (badge.mode === 'test')
    throw new ConflictError('Set your PIN from a Live badge.', 'BADGE_TEST_MODE');
  // A change proves the current personal PIN; with none set there is nothing to change.
  if (badge.badgePinHash === null)
    throw new ForbiddenError(BADGE_SETUP_COPY.codeInvalid, 'SETUP_CODE_INVALID');
  const subject: PortalPinSubject = {
    orgId: badge.orgId,
    staffId,
    userId: session.userId,
  };
  const reserved = await reservePortalPinAttempt(env.DB, subject, now);
  if (!reserved.reserved)
    throw new AppError('PIN_LOCKED', 429, 'Too many wrong PINs. Try again later.', {
      headers: { 'retry-after': String(Math.max(1, Math.ceil(reserved.retryAfterMs / 1000))) },
    });
  const right = await badgePinMatches(env, staffId, input.current, badge.badgePinHash);
  if (!right) throw new ForbiddenError('That PIN is not right.', 'PIN_INVALID');
  await releasePortalPinAttempt(env.DB, subject, now);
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
  const when = badgePinWrite(badge.passId, staffId, badge.badgePinHash);
  grantedAudit(
    g,
    ctx,
    {
      orgId: badge.orgId,
      actorType: 'user',
      actorId: session.userId,
      action: 'scan_staff.badge_pin_set',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { first: false },
    },
    when,
  );
  const write = addBadgePinSet(g, {
    staffId,
    hash,
    macVersion: macKeyVersion(env),
    now,
    previousSetAt: badge.badgePinSetAt,
    when,
  });
  const results = await g.commit();
  // The conditions held at read time; if one failed at write time nothing was written or audited.
  if (!results[g.indexOf(write)]?.results?.length)
    throw new ConflictError('The badge changed. Try again.', 'BADGE_CHANGED');
  await mailBadgeNotice(ctx, {
    orgId: badge.orgId,
    mode: badge.mode,
    kind: 'pin_set',
    staffName: badge.staffName,
    passIds: [badge.passId],
    admins: badge.role === 'manager',
  });
  return { ok: true };
}
