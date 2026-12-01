import type { Context } from 'hono';
import type { AppBindings } from '../../platform/context.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { isOrgActive } from '../orgs/active.ts';

/**
 * Org active, then the two rate limits (SA 2.5 steps 2 and 3). `orgActive` is the org's state from
 * the guard's batch, when that batch read this org; otherwise it is read here.
 */
export async function admit(
  c: Context<AppBindings>,
  orgId: string,
  actorKey: string,
  draftKey?: string,
  orgActive?: boolean,
): Promise<void> {
  if (!(orgActive ?? (await isOrgActive(serviceContext(c), orgId))))
    throw new ForbiddenError('This organization is suspended.', 'ORG_INACTIVE');
  if (draftKey) return enforceRateLimit(c.env, 'RL_SCAN_DRAFT', draftKey);
  // Both bindings are called at once; the org's refusal wins when both refuse, as in sequence.
  const [orgLimit, actorLimit] = await Promise.allSettled([
    enforceRateLimit(c.env, 'RL_SCAN_ORG', `org:${orgId}`),
    enforceRateLimit(c.env, 'RL_SCAN', actorKey),
  ]);
  if (orgLimit.status === 'rejected') throw orgLimit.reason;
  if (actorLimit.status === 'rejected') throw actorLimit.reason;
}
