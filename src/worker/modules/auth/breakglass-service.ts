import { batch } from '../../platform/db.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import { breakglassFingerprint, startBreakglassEpoch } from './breakglass-live.ts';
import * as repo from './repo.ts';
import { bumpCounter } from './repo-magic.ts';
import { type SignInContext, type SignInResult, startSession } from './service.ts';

export const BREAKGLASS_PROVIDER = 'breakglass';
const BREAKGLASS_EMAIL = 'breakglass@wallet.invalid';

/**
 * Admin sign-in that does not depend on Pocket ID. The token itself is checked by the handler;
 * this only resolves the dedicated user, refusing it when an admin has disabled it.
 */
export async function signInBreakglass(
  ctx: ServiceContext,
  sign: SignInContext,
): Promise<SignInResult> {
  const db = ctx.env.DB;
  let linked = await repo.findIdentity(db, BREAKGLASS_PROVIDER, BREAKGLASS_PROVIDER);
  if (!linked) {
    // The address must not belong to a user who is not the break-glass account: that user is never adopted.
    if (await repo.findUserByPrimaryEmail(db, BREAKGLASS_EMAIL)) {
      ctx.log.error('auth.breakglass_email_taken', { code: 'BREAKGLASS_EMAIL_TAKEN' });
      throw new ForbiddenError('Break-glass sign-in is unavailable.', 'BREAKGLASS_EMAIL_TAKEN');
    }
    // One batch: a failure between the two writes cannot leave a user with no link.
    const id = ctx.ids.id();
    const now = ctx.clock.now();
    await batch(db, [
      repo.insertUserStmt(db, { id, name: 'Break-glass admin', email: BREAKGLASS_EMAIL, now }),
      repo.insertIdentityStmt(db, {
        provider: BREAKGLASS_PROVIDER,
        subject: BREAKGLASS_PROVIDER,
        userId: id,
        emailClaim: null,
        emailVerified: false,
        groups: [],
        now,
      }),
    ]);
    linked = await repo.findIdentity(db, BREAKGLASS_PROVIDER, BREAKGLASS_PROVIDER);
  }
  const userId = linked?.user_id;
  if (!userId)
    throw new ForbiddenError('Break-glass sign-in is unavailable.', 'BREAKGLASS_UNLINKED');
  const user = await repo.getUser(ctx.env.DB, userId);
  if (user?.status !== 'active') {
    throw new ForbiddenError('Break-glass sign-in is disabled.', 'BREAKGLASS_DISABLED');
  }
  const fp = await breakglassFingerprint(ctx.env);
  if (fp) await startBreakglassEpoch(ctx.env, fp, ctx.clock.now());
  const result = await startSession(ctx, user.id, ['admin', 'user'], 'breakglass', user.name, sign);
  await recordAudit(ctx, {
    actorType: 'user',
    actorId: user.id,
    action: 'auth.breakglass_used',
    targetType: 'user',
    targetId: user.id,
    ipPrefix: sign.ipPrefix,
  });
  // The mail carries the network prefix and time only (the text goes into HTML unescaped): no token, no address, no user agent.
  ctx.waitUntil(
    emailPlatformAdmins(
      ctx,
      'Break-glass sign-in',
      `Break-glass sign-in at ${new Date(ctx.clock.now()).toISOString()} from ${sign.ipPrefix ?? 'an unknown network'}. If this was not you, turn break-glass off and rotate its token.`,
    ),
  );
  return result;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FAILURE_ROWS_PER_HOUR = 100;

/** Audits a wrong token, capped per hour so guessing cannot flood the log; the day count is exact. */
export async function recordBreakglassFailure(
  ctx: ServiceContext,
  prefix: string | null,
): Promise<void> {
  const now = ctx.clock.now();
  await bumpCounter(ctx.env.DB, 'breakglass:fail', now - (now % DAY));
  const rows = await bumpCounter(ctx.env.DB, 'audit:breakglass_failed', now - (now % HOUR));
  if (rows > FAILURE_ROWS_PER_HOUR + 1) return;
  if (rows === FAILURE_ROWS_PER_HOUR + 1) {
    ctx.log.error('auth.breakglass_failed_capped', { code: 'BREAKGLASS_FAILURE_CAP' });
    return;
  }
  await recordAudit(ctx, {
    actorType: 'system',
    action: 'auth.breakglass_failed',
    ipPrefix: prefix,
    detail: { reason: 'wrong_token' },
  });
}
