import { type AuthContext, assertOrgAccess } from '../../platform/auth.ts';
import { assertWorkbenchOrg } from '../../platform/auth-workbench.ts';
import { ForbiddenError, NotFoundError, orgTestOnly } from '../../platform/errors.ts';
import { assertKeyMayReadOrg } from '../../platform/repo-own-personal.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requireOrgCapability } from '../orgs/access.ts';
import { orgActorOf } from '../orgs/org-actor.ts';
import { tenantAuthorityOf } from './http.ts';
import type { Pass } from './repo-map.ts';
import { getPass, memberOfInactiveOrg } from './repo-read-pass.ts';
import { assertWritableMode, type PassScope, type ScopeArg } from './scope.ts';

/** Reads a pass for a change: missing, out of org, or (for API keys and sessions) the other mode fails. */
export async function getPassForWrite(db: D1Database, id: string, scope: ScopeArg): Promise<Pass> {
  return writablePass(await getPass(db, id, scope), scope);
}

/** `getPassForWrite` for a row the caller already read. */
export function writablePass(pass: Pass | null, scope: ScopeArg): Pass {
  if (!pass) throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
  assertWritableMode(scope, pass.mode);
  return pass;
}

export async function requireTenantPassRead(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
): Promise<void> {
  if (auth.kind === 'session') {
    // A Workbench token reads its own org only; a sandbox has no Live to read.
    assertWorkbenchOrg(auth, orgId);
    const membership = await requireOrgCapability(
      ctx,
      orgActorOf(auth),
      orgId,
      'passes:read',
    ).catch(async (error: unknown) => {
      if (
        error instanceof ForbiddenError &&
        (await memberOfInactiveOrg(ctx.env.DB, auth.userId, orgId))
      )
        throw new ForbiddenError(
          'Organization access changed. Reload and retry.',
          'ORG_ACCESS_CHANGED',
        );
      throw error;
    });
    if (auth.mode === 'live' && membership.testOnly) throw orgTestOnly();
  } else if (auth.kind === 'api_key') {
    assertOrgAccess(auth, orgId);
    await assertKeyMayReadOrg(ctx, auth, orgId);
  } else {
    throw new ForbiddenError();
  }
}

/** A pass in an org the caller is not a member of reads as missing, like an unknown id; a missing capability keeps its 403 on writes; on reads it is 404 too, as both refusals share FORBIDDEN. */
export async function hideForeign<T>(check: () => Promise<T>): Promise<T> {
  try {
    return await check();
  } catch (error) {
    if (
      error instanceof ForbiddenError &&
      (error.code === 'FORBIDDEN' || error.code === 'ORG_FORBIDDEN')
    )
      throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
    throw error;
  }
}

/** Pin follow-on reads to the same authorized tenant. */
export async function tenantPassForRead(
  ctx: ServiceContext,
  auth: AuthContext,
  id: string,
  scope: PassScope,
) {
  const pass = await getPass(ctx.env.DB, id, scope);
  if (!pass) throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
  await hideForeign(() => requireTenantPassRead(ctx, auth, pass.orgId));
  return { pass, scope: { ...scope, orgId: pass.orgId } };
}

/** Resolve the tenant before a direct write and pin subsequent reads to that organization. */
export async function tenantPassForWrite(
  ctx: ServiceContext,
  auth: AuthContext,
  id: string,
  scope: PassScope,
) {
  const pass = await getPass(ctx.env.DB, id, scope);
  if (!pass) throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
  await hideForeign(() => requireTenantPassRead(ctx, auth, pass.orgId));
  const authority = await tenantAuthorityOf(ctx, auth, pass.orgId, 'passes:operate');
  assertWritableMode(scope, pass.mode);
  return { pass, authority, scope: { ...scope, orgId: pass.orgId } };
}
