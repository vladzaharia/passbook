import { IdParamSchema } from '../../../shared/contracts/common.ts';
import { ScanStaffSchema } from '../../../shared/contracts/scanners.ts';
import { modeOf } from '../../platform/auth.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { membershipFor, staffAuthority } from './routes-staff-access.ts';
import { caller, KeyOrgQuery, keyStaff, staffOrgOf } from './routes-staff-admin.ts';
import { getStaffMember } from './staff-admin.ts';
import { getStaffByKey } from './staff-admin-key.ts';

/** One person, as the list shows them: a console session or a live org-bound `scanning:admin` key. */
export function registerStaffOne(router: ReturnType<typeof createRouter>): void {
  register(
    router,
    'scan-staff',
    {
      method: 'get',
      path: '/{id}',
      summary: 'Get one staff member',
      description:
        'One staff member as the staff list shows them. An org-bound API key reads only staff of its own organization.',
      auth: { scope: 'scanning:admin' },
      params: IdParamSchema,
      query: KeyOrgQuery,
      response: ScanStaffSchema,
    },
    async (c) => {
      const k = await caller(c, false);
      const { id } = c.req.valid('param');
      const orgId = staffOrgOf(k.auth, c.req.valid('query').orgId);
      if (k.auth.kind === 'api_key') {
        const staff = await keyStaff(k, orgId, id);
        const authority = await tenantAuthorityOf(k.ctx, k.auth, staff.orgId, 'scanning:manage');
        return c.json(await getStaffByKey(k.ctx, authority, k.actorId, staff));
      }
      if (k.auth.kind !== 'session' || !(await membershipFor(k.ctx, k.auth, orgId)))
        throw new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
      const authority = await staffAuthority(k.ctx, k.auth, orgId, 'scanning:read');
      return c.json(await getStaffMember(k.ctx, k.auth, authority, orgId, modeOf(k.auth), id));
    },
  );
}
