import type { z } from 'zod';
import type {
  ApprovalReceiptsSchema,
  MyBadgesSchema,
} from '../../../shared/contracts/scan-badges.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { myBadgeRows } from './repo-badges.ts';

/** The passes of the user that are staff badges, with whether a personal PIN is set. */
export async function listMyBadges(
  ctx: ServiceContext,
  userId: string,
): Promise<z.infer<typeof MyBadgesSchema>> {
  return { items: await myBadgeRows(ctx.env.DB, userId) };
}

/**
 * Overrides approved with the user's badge. Override approvals (`via: 'badge'` on `scan.approval.decided`)
 * are written by BL6, which is not on this base: until it lands there is nothing to list.
 */
export async function listMyApprovals(
  _ctx: ServiceContext,
  _userId: string,
): Promise<z.infer<typeof ApprovalReceiptsSchema>> {
  return { items: [] };
}
