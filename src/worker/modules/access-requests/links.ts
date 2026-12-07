import type { ServiceContext } from '../../platform/service-context.ts';
import { notPending } from './errors.ts';
import { requestBlocked } from './repo-links.ts';

export { markInvitedStmts } from './repo-links.ts';

/** Refuses an invitation for a request that is missing, not open, or already has a live or accepted invitation. */
export async function assertRequestPending(ctx: ServiceContext, id: string): Promise<void> {
  if (await requestBlocked(ctx.env.DB, id, ctx.clock.now())) throw notPending();
}

export { requestBlocked } from './repo-links.ts';
