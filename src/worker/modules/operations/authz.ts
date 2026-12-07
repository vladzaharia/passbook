import type { OrgCapability } from '../../../shared/contracts/org-membership.ts';
import { NARROW_SCOPES, scopeExercises } from '../../platform/api-scopes.ts';
import { type AuthContext, isOwnOnly } from '../../platform/auth.ts';
import {
  capabilityState,
  verifiedPlatformScopeOf,
  verifiedScopes,
} from '../../platform/auth-capability.ts';
import { workbenchPinOf } from '../../platform/auth-workbench.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type TenantPassWrite, tenantAuthorityOf } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { kindOf } from './kinds.ts';
import type { OperationRow } from './repo.ts';
import {
  type Fence,
  orgFence,
  platformFence,
  platformKeyFence,
  starterFence,
} from './repo-fence.ts';

/**
 * A key's gate verified one scope, the first it holds for the route's own capability. A kind needs another
 * capability, so tag a copy of the key with the scope it holds for that one (none: null). Sessions pass as is.
 */
function proverFor(auth: AuthContext, capability: OrgCapability): AuthContext | null {
  if (auth.kind !== 'api_key') return auth;
  const scope = auth.scopes.find(
    (s) => !NARROW_SCOPES.includes(s) && scopeExercises(s, capability),
  );
  if (!scope) return null;
  const copy = { ...auth };
  verifiedScopes.set(copy, scope);
  const state = capabilityState.get(auth);
  if (state) capabilityState.set(copy, state);
  return copy;
}

/**
 * The fence that lets `auth` read org rows of `capability` in `orgId`, or null. Null is also "no such org":
 * the caller learns nothing either way. The org and mode of the rows come from the actor row in SQL.
 */
export async function orgFenceFor(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  capability: OrgCapability,
): Promise<Fence | null> {
  // A Workbench token reads its own org's Test rows only; any other org is no org.
  const pin = workbenchPinOf(auth);
  if (pin && (pin.orgId !== orgId || (auth.kind !== 'scanner' && auth.mode !== 'test')))
    return null;
  // The same proof every tenant write makes; its refusals are "no such org" here.
  const prover = proverFor(auth, capability);
  if (!prover) return null;
  let authority: TenantPassWrite;
  try {
    authority = await tenantAuthorityOf(ctx, prover, orgId, capability);
  } catch (error) {
    if (error instanceof AppError) return null;
    throw error;
  }
  return orgFence(tenantPrincipal(authority), capabilityChecks(authority), ctx.clock.now());
}

/** Platform rows: a live admin session. Keys never read them in v1. */
export function platformFenceFor(ctx: ServiceContext, auth: AuthContext): Fence | null {
  if (auth.kind !== 'session' || !auth.roles.includes('admin') || auth.workbench) return null;
  return platformFence(
    { kind: 'platform', userId: auth.userId, sessionIdHash: auth.sessionId },
    ctx.clock.now(),
  );
}

/**
 * A Platform key (`platformKeys: 'own'`): only what that key started. The gate tagged the platform scope it holds;
 * the fence checks the key is live and its creator still an admin. Sessions and org keys never get this fence.
 */
export function platformKeyFenceFor(ctx: ServiceContext, auth: AuthContext): Fence | null {
  const scope = auth.kind === 'api_key' ? verifiedPlatformScopeOf(auth) : undefined;
  if (auth.kind !== 'api_key' || !scope || auth.orgId !== null) return null;
  return platformKeyFence({ kind: 'api_key', keyId: auth.keyId, scope }, ctx.clock.now());
}

/**
 * Starter rows: the person who started them; an own-only session only what its own session started. Never a
 * key, but a sandbox Workbench token: its owner's sandbox rows for its org, in Test. It stops and
 * retries only a kind that declares `tokenActs` (the act checks it). A member
 * token: only those in its org's Test mode.
 */
export function starterFenceFor(
  ctx: ServiceContext,
  auth: AuthContext,
  writer = false,
): Fence | null {
  const now = ctx.clock.now();
  if (auth.kind === 'api_key') {
    const pin = auth.workbench;
    return pin?.subject === 'sandbox_key' && auth.mode === 'test'
      ? starterFence(null, now, { pinnedSandbox: pin.orgId })
      : null;
  }
  return auth.kind === 'session'
    ? starterFence({ userId: auth.userId, sessionId: auth.sessionId }, now, {
        writer,
        ownSession: isOwnOnly(auth),
        pinnedOrg: auth.workbench?.orgId,
      })
    : null;
}

/** The fence for reading `row`, by its audience; null when the caller may not. */
export async function readFenceFor(
  ctx: ServiceContext,
  auth: AuthContext,
  row: Pick<OperationRow, 'audience' | 'org_id' | 'kind'>,
  capability: 'read' | 'write' = 'read',
): Promise<Fence | null> {
  if (verifiedPlatformScopeOf(auth))
    return capability === 'read' ? platformKeyFenceFor(ctx, auth) : null;
  if (row.audience === 'starter') return starterFenceFor(ctx, auth, capability === 'write');
  if (isOwnOnly(auth)) return null;
  if (row.audience === 'platform') return platformFenceFor(ctx, auth);
  const needed = kindOf(row.kind)?.[capability] ?? null;
  if (!needed || !row.org_id) return null;
  return orgFenceFor(ctx, auth, row.org_id, needed);
}
