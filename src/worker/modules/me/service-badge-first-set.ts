import type { z } from 'zod';
import type { SetBadgePinSchema } from '../../../shared/contracts/scan-badges.ts';
import { BADGE_SETUP_COPY, SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { normaliseSetupCode } from '../../../shared/print-code.ts';
import { STEP_UP_SECONDS } from '../../../shared/sign-in.ts';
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
import { setupCodeMatches } from '../scan/badge-setup.ts';
import { addBadgePinSet } from '../scan/repo-badge-pin.ts';
import { getBadgePinChangedAt, getBadgeSetup } from '../scan/repo-badge-setup.ts';
import { mailBadgeNotice } from '../scan/staff-badge-notice.ts';
import { hashBadgePin, pinMatches } from '../scan/staff-pin-hash.ts';
import { badgePinWrite, ownedBadge, setupCodeHolds } from './repo-badge-pin.ts';
import {
  releaseSetupAttempt,
  reserveSetupAttempt,
  type SetupAttempt,
} from './repo-badge-setup-attempts.ts';

type FirstSet = Extract<z.infer<typeof SetBadgePinSchema>, { setupCode: string }>;

const invalid = () => new ForbiddenError(BADGE_SETUP_COPY.codeInvalid, 'SETUP_CODE_INVALID');
const expired = () => new ForbiddenError(BADGE_SETUP_COPY.codeExpired, 'SETUP_CODE_EXPIRED');

/**
 * First set of the personal badge PIN: the holder's recent sign-in plus the one-time setup code, and
 * nothing else (the staff PIN is no proof). Order: the link is theirs (one 404 otherwise, so a stranger
 * learns nothing), the sign-in is recent, the attempt is counted (code and user, one batch), the code is
 * unexpired, the code matches, then the write runs only if the code is still the one that matched and no
 * PIN exists. A Test badge runs the same checks on its own code and writes nothing.
 */
export async function setFirstBadgePin(
  ctx: ServiceContext,
  session: { userId: string; sessionId: string; authTime?: number | null },
  staffId: string,
  input: FirstSet,
): Promise<{ ok: true; dryRun?: true }> {
  const { env } = ctx;
  const now = ctx.clock.now();
  const badge = await ownedBadge(env.DB, session.userId, staffId, session.sessionId, input.badgeId);
  if (!badge) throw new NotFoundError('Badge not found.', 'BADGE_NOT_FOUND');
  // One line per refusal: a stable event and reason, ids only.
  const refuse = <E extends Error>(reason: string, err: E): E => {
    ctx.log.warn('scan.badge_setup.refused', {
      code: 'BADGE_SETUP_REFUSED',
      reason,
      orgId: badge.orgId,
      staffId,
      badgeId: badge.badgeId,
      userId: session.userId,
    });
    return err;
  };
  const test = badge.mode === 'test';
  const signedAt = session.authTime ?? badge.sessionAt;
  if (signedAt == null || now - signedAt > STEP_UP_SECONDS * 1000)
    throw refuse('step_up', new ForbiddenError('Sign in again to set a PIN.', 'STEP_UP_REQUIRED'));
  const setup = await getBadgeSetup(env.DB, badge.orgId, badge.badgeId);
  const attempt: SetupAttempt = {
    orgId: badge.orgId,
    badgeId: badge.badgeId,
    userId: session.userId,
    issuedAt: setup?.issuedAt ?? 0,
    expiresAt: setup?.expiresAt ?? 0,
  };
  const reserved = await reserveSetupAttempt(env.DB, attempt, now);
  if (!reserved.reserved) {
    const wait = reserved.codeSpent
      ? Math.max(reserved.retryAfterMs, (setup?.expiresAt ?? now) - now)
      : reserved.retryAfterMs;
    throw refuse(
      'locked',
      new AppError('PIN_LOCKED', 429, 'Too many wrong codes. Try again later.', {
        headers: { 'retry-after': String(Math.max(1, Math.ceil(wait / 1000))) },
      }),
    );
  }
  const code = normaliseSetupCode(input.setupCode);
  if (!setup?.hash || setup.macVersion == null || setup.expiresAt == null || code === null)
    throw refuse('no_code', invalid());
  // Decided from the row before any compare.
  if (setup.expiresAt <= now) throw refuse('expired', expired());
  if (!test) {
    // A PIN exists, or the code is older than the last PIN change: it is dead.
    const changedAt = (await getBadgePinChangedAt(env.DB, badge.orgId, staffId)) ?? 0;
    if (badge.badgePinHash !== null || (setup.issuedAt ?? 0) <= changedAt)
      throw refuse('dead_code', invalid());
  }
  let match = false;
  try {
    match = await setupCodeMatches(
      env,
      { hash: setup.hash, macVersion: setup.macVersion },
      { orgId: badge.orgId, badgeId: badge.badgeId, issuedAt: setup.issuedAt ?? 0, code },
    );
  } catch {
    // A retired or missing MAC root cannot check the code: it counts as expired, never a 500.
    ctx.log.error('scan.badge_setup', { orgId: badge.orgId, code: 'BADGE_SETUP_FAILED' });
    throw refuse('mac_unavailable', expired());
  }
  if (!match) throw refuse('mismatch', invalid());
  await releaseSetupAttempt(env.DB, attempt);
  if (test) return { ok: true, dryRun: true };
  if (await pinMatches(env, staffId, input.pin, badge.staffPinHash))
    throw refuse('pin_weak', new BadRequestError(SCAN_BADGE_COPY.pinWeak, 'PIN_WEAK'));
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
  const when = [
    ...badgePinWrite(badge.passId, staffId, null),
    setupCodeHolds(badge.badgeId, setup.hash, now),
  ];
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
      detail: { first: true, via: 'setup_code' },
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
  // Two first sets cannot both win: the loser's conditions fail, nothing is written or audited.
  if (!results[g.indexOf(write)]?.results?.length)
    throw refuse(
      'badge_changed',
      new ConflictError('The badge changed. Try again.', 'BADGE_CHANGED'),
    );
  await mailBadgeNotice(ctx, {
    orgId: badge.orgId,
    mode: badge.mode,
    kind: 'pin_set',
    staffName: badge.staffName,
    passIds: [badge.passId],
    admins: true,
    ready: true,
  });
  return { ok: true };
}
