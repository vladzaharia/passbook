import type { GoogleIssuerRetired } from '../../../shared/contracts/wallet-google-issuers.ts';
import type { GoogleIssuerRun } from '../../../shared/contracts/wallet-providers.ts';
import type { AuthContext, SessionAuth } from '../../platform/auth.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requireManagedSlot } from '../identities/identity-gates.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { latestManagedRun, startManagedIssuer } from './issuer-provision.ts';
import { credentialById } from './repo-credentials.ts';
import { retireGoogleIssuer } from './repo-google-retire.ts';

function sessionOf(auth: SessionAuth): SessionAuth {
  if (auth?.kind !== 'session') throw new ForbiddenError();
  return auth;
}

/** An org owner asks for a managed issuer: a live session, `integrations:manage`, and a free slot of the `identity.managed` limit. */
export async function requestManagedIssuer(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  brandId: string | null = null,
): Promise<GoogleIssuerRun> {
  if (auth.kind !== 'session' && auth.kind !== 'api_key') throw new ForbiddenError();
  if (auth.mode !== 'live')
    throw new ForbiddenError(
      'The requested mode does not match the session.',
      'WALLET_MODE_MISMATCH',
    );
  await tenantAuthorityOf(ctx, auth, orgId, 'org:manage');
  await requireManagedSlot(ctx, orgId, 'google', brandId);
  const by =
    auth.kind === 'session' ? { createdBy: auth.userId } : { createdBy: null, keyId: auth.keyId };
  return (await startManagedIssuer(ctx, { orgId, brandId, ...by })).run;
}

export async function managedIssuerStatus(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
  brandId: string | null = null,
): Promise<{ run: GoogleIssuerRun | null }> {
  await tenantAuthorityOf(ctx, sessionOf(auth), orgId, 'integrations:read');
  return { run: await latestManagedRun(ctx, orgId, brandId) };
}

/** Retires a brand's managed issuer for good: no replacement, existing objects keep updating. The org's never retires. */
export async function retireManagedIssuer(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  credentialId: string,
): Promise<GoogleIssuerRetired> {
  if (auth.kind !== 'session' && auth.kind !== 'api_key') throw new ForbiddenError();
  if (auth.mode !== 'live')
    throw new ForbiddenError(
      'The requested mode does not match the session.',
      'WALLET_MODE_MISMATCH',
    );
  const authority = await tenantAuthorityOf(ctx, auth, orgId, 'org:manage');
  const row = await credentialById(ctx.env.DB, credentialId);
  if (
    !row ||
    row.org_id !== orgId ||
    row.scope !== 'org' ||
    row.provider !== 'google' ||
    row.provenance !== 'managed' ||
    row.revoked_at !== null
  )
    throw new NotFoundError();
  if (row.retired_at !== null && row.retired_at !== undefined)
    throw new ConflictError('This issuer is already retired.', 'BRAND_ID_RETIRED');
  // The org enrolment has no other issuer to move to, so only a brand's issuer retires.
  if (row.brand_id === null || row.brand_id === undefined)
    throw new ConflictError("Only a brand's issuer can be retired.", 'CONFLICT');
  const at = await retireGoogleIssuer(
    ctx,
    {
      principal: tenantPrincipal(authority),
      checks: capabilityChecks(authority),
      actorType: auth.kind === 'session' ? 'user' : 'api_key',
      actorId: auth.kind === 'session' ? auth.userId : auth.keyId,
    },
    { orgId, credentialId, brandId: row.brand_id },
  );
  return { credentialId, brandId: row.brand_id ?? null, retiredAt: at };
}
