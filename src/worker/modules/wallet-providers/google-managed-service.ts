import type { GoogleIssuerRun } from '../../../shared/contracts/wallet-providers.ts';
import type { AuthContext, SessionAuth } from '../../platform/auth.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requireManagedSlot } from '../identities/identity-gates.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { latestManagedRun, startManagedIssuer } from './issuer-provision.ts';

function sessionOf(auth: SessionAuth): SessionAuth {
  if (auth?.kind !== 'session') throw new ForbiddenError();
  return auth;
}

/** An org owner asks for a managed issuer: a live session, `integrations:manage`, and a free slot of the `identity.managed` limit. */
export async function requestManagedIssuer(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
): Promise<GoogleIssuerRun> {
  if (auth.kind !== 'session' && auth.kind !== 'api_key') throw new ForbiddenError();
  if (auth.mode !== 'live')
    throw new ForbiddenError(
      'The requested mode does not match the session.',
      'WALLET_MODE_MISMATCH',
    );
  await tenantAuthorityOf(ctx, auth, orgId, 'org:manage');
  await requireManagedSlot(ctx, orgId, 'google');
  const by =
    auth.kind === 'session' ? { createdBy: auth.userId } : { createdBy: null, keyId: auth.keyId };
  return (await startManagedIssuer(ctx, { orgId, ...by })).run;
}

export async function managedIssuerStatus(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
): Promise<{ run: GoogleIssuerRun | null }> {
  await tenantAuthorityOf(ctx, sessionOf(auth), orgId, 'integrations:read');
  return { run: await latestManagedRun(ctx, orgId) };
}
