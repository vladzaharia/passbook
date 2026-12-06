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
  /** A route with its own budget (drafts, images): only that limiter counts, never `RL_SCAN`. */
  own?: { limiter: 'RL_SCAN_DRAFT' | 'RL_SCAN_IMAGE'; key: string },
  /** A function defers the org read until the limits pass, so a refused call costs no read. */
  orgActive?: boolean | (() => Promise<boolean | undefined>),
): Promise<void> {
  const deferred = typeof orgActive === 'function';
  const checkOrg = async () => {
    const active = deferred ? await orgActive() : orgActive;
    if (!(active ?? (await isOrgActive(serviceContext(c), orgId))))
      throw new ForbiddenError('This organization is suspended.', 'ORG_INACTIVE');
  };
  if (!deferred) await checkOrg();
  if (own) {
    await enforceRateLimit(c.env, own.limiter, own.key);
    if (deferred) await checkOrg();
    return;
  }
  // Both bindings are called at once; the org's refusal wins when both refuse, as in sequence.
  const [orgLimit, actorLimit] = await Promise.allSettled([
    enforceRateLimit(c.env, 'RL_SCAN_ORG', `org:${orgId}`),
    enforceRateLimit(c.env, 'RL_SCAN', actorKey),
  ]);
  for (const r of [orgLimit, actorLimit]) if (r.status === 'rejected') throw r.reason;
  if (deferred) await checkOrg();
}
