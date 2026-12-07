import { NotFoundError } from '../../../platform/errors.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { findPracticeManager } from '../../scan/practice-manager.ts';
import { ensurePracticeManagerRow } from '../../scan/practice-manager-make.ts';
import { requireTest } from '../kit-support.ts';
import type { KitBuilder } from '../types.ts';

/**
 * Sam Practice is the org's one `practice = 1` manager row, shared by everyone and kept out of seats
 * and Live lists, so it is never registered or discarded. The lesson adds Dana Practice by hand.
 */
export const kitBuilder: KitBuilder = {
  shared: true,
  async build(scope, piece) {
    requireTest(scope);
    const { ctx, auth, orgId } = scope;
    const setupAuthority = await tenantAuthorityOf(ctx, auth, orgId, 'scanning:manage');
    if (piece === 'staff:sam') {
      const authority = await tenantAuthorityOf(ctx, auth, orgId, 'passes:operate');
      await ensurePracticeManagerRow(
        ctx,
        { userId: auth.userId, authority, setupAuthority },
        orgId,
      );
      const sam = await findPracticeManager(ctx, orgId);
      return { kind: 'scan-staff', id: sam.id };
    }
    throw new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
  },
};
