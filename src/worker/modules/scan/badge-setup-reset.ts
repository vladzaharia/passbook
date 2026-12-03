import type { z } from 'zod';
import type { ResetBadgePinResponseSchema } from '../../../shared/contracts/scan-badges.ts';
import type { AuthContext } from '../../platform/auth.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { activeBadgeOf, replaceSetupCode } from './badge-setup-issue.ts';
import { authorized, resetBadgePin } from './staff-admin-badges.ts';

/**
 * Resets the personal badge PIN and clears the person's setup codes. With `badgeId` it then issues a fresh
 * code for that link, once. The link is checked first, so a wrong id resets nothing.
 */
export async function resetBadgePinWithSetup(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  badgeId: string | undefined,
): Promise<z.infer<typeof ResetBadgePinResponseSchema>> {
  if (badgeId === undefined) return resetBadgePin(ctx, auth, orgId, staffId);
  const { authority } = await authorized(ctx, auth, orgId, staffId, 'org:manage');
  const row = await activeBadgeOf(ctx, authority, staffId, badgeId);
  const reset = await resetBadgePin(ctx, auth, orgId, staffId);
  const setup = await replaceSetupCode(ctx, authority, staffId, row.id, false);
  return { ...reset, setup };
}
