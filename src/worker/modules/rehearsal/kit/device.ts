import { tenantAuthorityOf } from '../../passes/http.ts';
import { startAdminSetup } from '../../scan/scanning-session-admin-setup.ts';
import { requireTest } from '../kit-support.ts';
import type { KitBuilder } from '../types.ts';

const ZONE = 'America/Los_Angeles';

/** Scan as Admin: the person's own Test scanner, which is the kit's only device. Reused if it exists. */
export const kitBuilder: KitBuilder = {
  async build(scope) {
    requireTest(scope);
    const { ctx, auth, orgId } = scope;
    const authority = await tenantAuthorityOf(ctx, auth, orgId, 'scanning:manage');
    const made = await startAdminSetup(
      ctx,
      auth.userId,
      'test',
      { orgId, timeZone: ZONE },
      new URL(ctx.env.PUBLIC_BASE_URL).origin,
      authority,
    );
    return { kind: 'scan-device', id: made.setupId };
  },
};
