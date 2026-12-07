import { tenantAuthorityOf } from '../../passes/http.ts';
import { readOrgTimeZone } from '../../scan/repo-org-clock.ts';
import { startAdminSetup } from '../../scan/scanning-session-admin-setup.ts';
import { requireTest } from '../kit-support.ts';
import type { KitBuilder } from '../types.ts';

/** Scan as Admin: the person's own Test scanner, which is the kit's only device. Shared and unregistered: it is the Console's own setup, so discard leaves it. */
export const kitBuilder: KitBuilder = {
  shared: true,
  async build(scope) {
    requireTest(scope);
    const { ctx, auth, orgId } = scope;
    const authority = await tenantAuthorityOf(ctx, auth, orgId, 'scanning:manage');
    const made = await startAdminSetup(
      ctx,
      auth.userId,
      'test',
      { orgId, timeZone: await readOrgTimeZone(ctx.env.DB, orgId) },
      new URL(ctx.env.PUBLIC_BASE_URL).origin,
      authority,
    );
    return { kind: 'scan-device', id: made.setupId };
  },
};
