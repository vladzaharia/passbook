import { IdParamSchema } from '../../../shared/contracts/common.ts';
import { LinkScanStaffSchema, ScanStaffSchema } from '../../../shared/contracts/scanners.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf } from '../passes/http.ts';
import { OrgQuery } from './routes-staff-access.ts';
import { linkStaff, unlinkStaff } from './staff-admin-link.ts';

type Router = ReturnType<typeof createRouter>;

const CODES = [
  'SCAN_STAFF_USER_NOT_FOUND',
  'SCAN_STAFF_USER_LINKED',
  'SCAN_STAFF_ALREADY_LINKED',
  'SCAN_STAFF_REVOKED',
  'SCAN_STAFF_LINK_ORG',
  'SCAN_STAFF_CHANGED',
];

/** Link a staff member to a PassBook user and unlink them: a console session after the session guard. */
export function registerStaffLink(router: Router): void {
  register(
    router,
    'scan-staff',
    {
      method: 'put',
      path: '/{id}/link',
      summary: 'Link a staff member to the PassBook user with this email',
      params: IdParamSchema,
      query: OrgQuery,
      body: LinkScanStaffSchema.strict(),
      response: ScanStaffSchema,
      codes: CODES,
    },
    async (c) =>
      c.json(
        await linkStaff(
          serviceContext(c),
          authOf(c),
          c.req.valid('query').orgId,
          c.req.valid('param').id,
          c.req.valid('json').email,
        ),
      ),
  );
  register(
    router,
    'scan-staff',
    {
      method: 'delete',
      path: '/{id}/link',
      summary: 'Unlink a staff member from their PassBook user',
      params: IdParamSchema,
      query: OrgQuery,
      response: ScanStaffSchema,
      codes: ['SCAN_STAFF_CHANGED'],
    },
    async (c) =>
      c.json(
        await unlinkStaff(
          serviceContext(c),
          authOf(c),
          c.req.valid('query').orgId,
          c.req.valid('param').id,
        ),
      ),
  );
}
