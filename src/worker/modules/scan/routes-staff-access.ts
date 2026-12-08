import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrgAccess } from '../orgs/access.ts';
import { orgActorOf } from '../orgs/org-actor.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { type StaffAuthority, staffTarget } from './staff-admin.ts';

export const OrgQuery = z.object({ orgId: IdSchema });

type StaffCapability = 'scanning:read' | 'scanning:manage';

export async function membershipFor(ctx: ServiceContext, auth: AuthContext, orgId: string) {
  if (auth.kind !== 'session') throw new UnauthenticatedError();
  return getOrgAccess(ctx, orgActorOf(auth), orgId);
}

export async function staffAuthority(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  capability: StaffCapability,
): Promise<StaffAuthority> {
  const authority = await tenantAuthorityOf(ctx, auth, orgId, capability);
  if (authority.kind !== 'session') throw new ForbiddenError();
  return authority;
}

/** Resolve the staff row in the selected organization before authorizing its actual organization. */
export async function authorizedStaff(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  id: string,
  practice = false,
) {
  const staff = await staffTarget(
    ctx,
    orgId,
    id,
    practice && auth.kind === 'session' ? auth.userId : undefined,
  );
  if (!staff || !(await membershipFor(ctx, auth, staff.orgId)))
    throw new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
  const authority = await staffAuthority(ctx, auth, staff.orgId, 'scanning:manage');
  return { staff, authority };
}
