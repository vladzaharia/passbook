import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { bump } from '../../platform/counters.ts';
import { AppError, ForbiddenError, RateLimitedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import type { ScanActor } from './actor.ts';

/** The one answer to every refusal of a badge: it says nothing of the person, the pass or the level. */
export const notAccepted = (): ForbiddenError =>
  new ForbiddenError("This badge can't sign in here.", 'BADGE_NOT_ACCEPTED');

/** A refused read answers `notAccepted`, except a code whose step was already read: that one asks for the next code. */
export const badgeRefusal = (refusal: { code: string }): AppError =>
  refusal.code === 'BADGE_CODE_USED'
    ? new AppError('BADGE_CODE_USED', 409, 'That code was already used. Scan the next one.')
    : notAccepted();

/** A kiosk takes no badge step-up or override: the allowlist refuses it, and so does the service. Only its sign-in is open. */
export const refuseKiosk = (scanner: { deviceRole?: unknown } | null | undefined): void => {
  if (isKioskRole(scanner?.deviceRole))
    throw new ForbiddenError('A kiosk cannot do this.', 'KIOSK_NOT_ALLOWED');
};

/** Badge reads per device per window: every read counts, a refusal included. */
export async function limitBadgeReads(ctx: ServiceContext, scannerId: string): Promise<void> {
  const now = ctx.clock.now();
  const window = BADGE_LIMITS.readsWindowMs;
  const start = now - (now % window);
  const used = await bump(ctx.env.DB, `badge-read:${scannerId}`, start);
  if (used > BADGE_LIMITS.readsPerDevice)
    throw new RateLimitedError(Math.max(1, Math.ceil((start + window - now) / 1000)));
}

/** The cause goes to the audit row and the log, never to the client. */
export async function auditBadgeRefusal(
  ctx: ServiceContext,
  actor: ScanActor,
  action: string,
  refusal: { code: string; cause: string },
): Promise<void> {
  const scannerId = actor.scanner?.id ?? null;
  await ctx.env.DB.batch([
    auditStmt(ctx.env.DB, ctx, {
      orgId: actor.orgId,
      actorType: 'scanner',
      actorId: scannerId,
      action,
      targetType: 'scanner',
      targetId: scannerId,
      detail: { code: refusal.code, cause: refusal.cause },
    }),
  ]).catch((error: unknown) => {
    ctx.log.error('scan.badge_audit_failed', {
      orgId: actor.orgId,
      code: error instanceof AppError ? error.code : 'AUDIT_FAILED',
    });
  });
}

/** A refused see-desk approval: the cause goes to the audit row, never to the screen. */
export const auditApprovalRefused = (
  ctx: ServiceContext,
  actor: ScanActor,
  refusal: { code: string; cause: string },
) => auditBadgeRefusal(ctx, actor, 'scan.kiosk.approval_refused', refusal);
