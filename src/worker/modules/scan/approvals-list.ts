import type { z } from 'zod';
import type { MyApprovalsSchema } from '../../../shared/contracts/my-approvals.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { approvalsOfOwner } from './repo-approvals.ts';

/** `GET /me/approvals`: overrides approved with badges on the user's passes, newest first. */
export async function listMyApprovals(
  ctx: ServiceContext,
  userId: string,
): Promise<z.infer<typeof MyApprovalsSchema>> {
  const rows = await approvalsOfOwner(ctx.env.DB, userId, 100);
  return {
    items: rows.map((r) => ({
      id: r.id,
      summary: r.receipt,
      device: r.device,
      requester: r.requester,
      at: r.at,
      state: r.disowned ? ('disowned' as const) : r.used ? ('used' as const) : ('granted' as const),
    })),
  };
}
