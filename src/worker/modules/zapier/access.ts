import { type AuthContext, modeOf, verifiedScopeOf } from '../../platform/auth.ts';
import { ForbiddenError, UnauthenticatedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { tenantOrgAccessRevision, tenantPassAuthorityValid } from '../passes/repo-authority.ts';
import type { WebhookAccess } from '../webhooks/access.ts';
import { boundConnection } from './repo.ts';

/** A verified `zapier:hooks` key and the connection it is bound to. Hooks are managed with it, never with a session. */
export interface ZapierAccess extends WebhookAccess {
  keyId: string;
  connectionId: string;
  orgName: string;
}

/**
 * Only a `zapier:hooks` key bound to a live Zapier connection of its own org passes: a session, a key with any other
 * scope, a templates-limited key and an unbound key are all refused. `tenantAuthorityOf` refuses this scope by design
 * (it is no tenant capability), so the authority is built here and checked against the key's row.
 */
export async function authorizeZapier(
  ctx: ServiceContext,
  auth: AuthContext | undefined,
): Promise<ZapierAccess> {
  if (!auth) throw new UnauthenticatedError();
  if (
    auth.kind !== 'api_key' ||
    auth.orgId === null ||
    auth.limited ||
    verifiedScopeOf(auth) !== 'zapier:hooks' ||
    !auth.scopes.includes('zapier:hooks')
  )
    throw new ForbiddenError();
  const orgAccessRevision = await tenantOrgAccessRevision(ctx.env.DB, auth.orgId);
  if (orgAccessRevision === null) throw new ForbiddenError();
  const authority = {
    kind: 'api_key' as const,
    orgId: auth.orgId,
    orgAccessRevision,
    keyId: auth.keyId,
    keyOrgId: auth.orgId,
    scopes: [...auth.scopes],
    scope: 'zapier:hooks' as const,
    mode: modeOf(auth),
  };
  if (!(await tenantPassAuthorityValid(ctx.env.DB, authority, ctx.clock.now())))
    throw new ForbiddenError();
  const bound = await boundConnection(ctx.env.DB, auth.keyId, auth.orgId);
  if (!bound)
    throw new ForbiddenError('This key is not bound to a Zapier connection.', 'ZAPIER_KEY_UNBOUND');
  return { authority, canManage: true, keyId: auth.keyId, ...bound };
}
