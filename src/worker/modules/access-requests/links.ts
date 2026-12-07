import { normalizeEmail } from '../../../shared/email.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { notPending } from './errors.ts';
import { requestBlocked } from './repo-links.ts';

export { markInvitedStmts } from './repo-links.ts';

/** Refuses an invitation for a request that is missing, not open, for another address, or already has a live or accepted invitation. */
export async function assertRequestPending(
  ctx: ServiceContext,
  id: string,
  email: string,
): Promise<void> {
  if (await requestBlocked(ctx.env.DB, id, ctx.clock.now(), { email: normalizeEmail(email) }))
    throw notPending();
}

export { requestBlocked, requestStatus } from './repo-links.ts';

/** True when the request guard is what stopped a batch; a failed check never hides the original error. */
export async function guardFailed(
  ctx: ServiceContext,
  id: string,
  email: string,
): Promise<boolean> {
  try {
    return await requestBlocked(ctx.env.DB, id, ctx.clock.now(), { email: normalizeEmail(email) });
  } catch {
    ctx.log.warn('access_request.guard_check_failed', {
      code: 'ACCESS_REQUEST_GUARD_CHECK_FAILED',
    });
    return false;
  }
}
