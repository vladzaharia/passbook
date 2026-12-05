import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { assertKeyMayReadOrg } from '../../platform/repo-own-personal.ts';
import { activeMembership } from '../orgs/repo-members.ts';
import {
  authOf,
  passScopeOf,
  svc,
  type TenantPassWrite,
  tenantAuthorityOf,
} from '../passes/http.ts';
import { type BroadcastScope, requireBroadcast } from './guards.ts';

type Ctx = Parameters<typeof authOf>[0];

/** A change edits pass inputs, so an API key needs passes:write beside messages:write. */
export const canChange = (c: Ctx): boolean => {
  const auth = authOf(c);
  return auth.kind !== 'api_key' || auth.scopes.includes('passes:write');
};

type BroadcastCapability = 'messages:read' | 'messages:manage';

/** Bind by-id access to the stored org, masking resources outside a session's memberships. */
export async function scopeOf(
  c: Ctx,
  id: string,
  capability: BroadcastCapability,
): Promise<BroadcastScope> {
  const ctx = svc(c);
  const auth = authOf(c);
  const scope = passScopeOf(c);
  const row = await requireBroadcast(ctx, id, scope);
  await assertKeyMayReadOrg(
    ctx,
    auth,
    row.org_id,
    () => new NotFoundError('Message not found.', 'BROADCAST_NOT_FOUND'),
  );
  let authority: TenantPassWrite;
  try {
    authority = await tenantAuthorityOf(ctx, auth, row.org_id, capability);
  } catch (error) {
    if (
      error instanceof ForbiddenError &&
      auth.kind === 'session' &&
      !(await activeMembership(ctx.env.DB, auth.userId, row.org_id))
    ) {
      throw new NotFoundError('Message not found.', 'BROADCAST_NOT_FOUND');
    }
    throw error;
  }
  // A session that changes passes needs passes:operate too: without it the run would fail at its first write.
  if (row.kind === 'change' && capability === 'messages:manage' && auth.kind === 'session')
    await tenantAuthorityOf(ctx, auth, row.org_id, 'passes:operate');
  return { ...scope, orgId: row.org_id, canChange: canChange(c), authority };
}
