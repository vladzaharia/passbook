import { ForbiddenError, NotFoundError } from '../../../platform/errors.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { findPracticeManager } from '../../scan/practice-manager.ts';
import { ensurePracticeManagerRow } from '../../scan/practice-manager-make.ts';
import { createStaff } from '../../scan/staff-admin.ts';
import { requireTest } from '../kit-support.ts';
import type { KitBuilder } from '../types.ts';

/**
 * Sam Practice is the org's one `practice = 1` manager row, shared by everyone and kept out of seats
 * and Live lists. Dana Practice is an ordinary Door row: the unique index allows one practice row per
 * org, so she takes a seat until discard disables her.
 */
export const kitBuilder: KitBuilder = {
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
    if (piece !== 'staff:dana')
      throw new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
    if (setupAuthority.kind !== 'session') throw new ForbiddenError();
    const made = await createStaff(ctx, auth, setupAuthority, 'test', {
      orgId,
      name: 'Dana Practice',
      role: 'door',
    });
    return { kind: 'scan-staff', id: made.staff.id };
  },
};
