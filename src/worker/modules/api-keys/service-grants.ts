import type { z } from 'zod';
import type { RevokedApiKeyGrantsSchema } from '../../../shared/contracts/index.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { revokeOrgInvitation, revokeOrgMembership } from '../orgs/membership-service.ts';
import { grantIds } from './repo-grants.ts';

type Outcome = z.infer<typeof RevokedApiKeyGrantsSchema>;

/**
 * Removes the pending invitations and active members recorded against a key, through the org services, so each
 * removal is audited as the caller's own. A removal the services refuse (the last org admin, a changed row) is
 * counted as skipped and the rest go on.
 */
export async function revokeKeyGrants(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string | null,
  keyId: string,
): Promise<Outcome> {
  const out: Outcome = { revokedMembers: 0, revokedInvitations: 0, skipped: 0 };
  if (orgId === null) return out;
  const ids = await grantIds(ctx.env.DB, keyId, orgId, ctx.clock.now());
  const attempt = async (
    run: () => Promise<void>,
    count: 'revokedMembers' | 'revokedInvitations',
  ) => {
    try {
      await run();
      out[count] += 1;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      out.skipped += 1;
    }
  };
  for (const id of ids.invitations)
    await attempt(() => revokeOrgInvitation(ctx, auth, orgId, id), 'revokedInvitations');
  for (const id of ids.memberships)
    await attempt(() => revokeOrgMembership(ctx, auth, orgId, id), 'revokedMembers');
  return out;
}
