import type { z } from 'zod';
import type {
  MyApprovalSchema,
  MyApprovalsSchema,
} from '../../../shared/contracts/my-approvals.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type ApprovalRow, approvalsOfOwner } from './repo-approvals.ts';

/** `GET /me/approvals`: overrides approved with badges on the user's passes, newest first. */
export async function listMyApprovals(
  ctx: ServiceContext,
  userId: string,
): Promise<z.infer<typeof MyApprovalsSchema>> {
  const rows = await approvalsOfOwner(ctx.env.DB, userId, 100);
  return { items: rows.map(toItem) };
}

/** `GET /me/approvals/{id}`: one of the user's approvals, however old; another person's id is not found. */
export async function getMyApproval(
  ctx: ServiceContext,
  userId: string,
  id: string,
): Promise<z.infer<typeof MyApprovalSchema>> {
  const [row] = await approvalsOfOwner(ctx.env.DB, userId, 1, id);
  if (!row) throw new NotFoundError('Approval not found.', 'APPROVAL_NOT_FOUND');
  return toItem(row);
}

function toItem(r: ApprovalRow): z.infer<typeof MyApprovalSchema> {
  return {
    id: r.id,
    summary: r.receipt,
    device: r.device,
    requester: r.requester,
    at: r.at,
    state: r.disowned ? 'disowned' : r.used ? 'used' : 'granted',
  };
}
