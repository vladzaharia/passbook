import type { ServiceContext } from '../../platform/service-context.ts';
import { hasLiveAdminSession } from '../idp/repo-sources.ts';
import { getOrgAccess } from '../orgs/access.ts';
import type { OrgActor } from '../orgs/org-actor.ts';
import { keyCanReissue } from './repo-wallet-reissue.ts';

/**
 * Whoever started the reissue still may: a member who holds `passes:operate`, a platform admin with a live
 * sign-in, or a live key with `passes:write` for the org. A system start has no one to re-prove.
 */
export async function reissueStarterStill(
  ctx: ServiceContext,
  starter: { type: 'user' | 'api_key' | 'system'; id: string | null },
  orgId: string,
  /** The starter as an unscoped actor, built by the job handler (a job holds no session); only read for a user. */
  starterActor: OrgActor | null,
): Promise<boolean> {
  if (starter.type === 'system') return true;
  if (!starter.id) return false;
  const now = ctx.clock.now();
  if (starter.type === 'user') {
    if (!starterActor || starterActor.userId !== starter.id) return false;
    const access = await getOrgAccess(ctx, starterActor, orgId);
    if (access?.capabilities.includes('passes:operate')) return true;
    return hasLiveAdminSession(ctx.env.DB, starter.id, now);
  }
  return keyCanReissue(ctx.env.DB, starter.id, orgId, now);
}
