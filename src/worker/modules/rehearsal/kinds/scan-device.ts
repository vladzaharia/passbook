import { NotFoundError } from '../../../platform/errors.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { adminDeviceOwner } from '../repo-kit.ts';
import type { PracticeKind } from '../types.ts';

/**
 * Scan as Admin is the person's own scanner, the same one the Console's Scan as Admin opens, and
 * nothing in it is practice data: discard leaves it. Only its owner can mark it.
 */
export const practiceKind: PracticeKind = {
  label: 'Scan as Admin',
  async verify({ ctx, auth, orgId }, id) {
    await tenantAuthorityOf(ctx, auth, orgId, 'scanning:read');
    const device = await adminDeviceOwner(ctx.env.DB, orgId, id);
    if (!device) throw new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
    return { createdAt: device.createdAt, createdBy: device.userId };
  },
  async discard() {},
};
