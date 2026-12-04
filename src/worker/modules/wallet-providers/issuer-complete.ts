import type { GoogleIssuerRun } from '../../../shared/contracts/wallet-providers.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { findOpenRun, getRun, patchRunRef } from '../identities/repo-runs.ts';
import { GoogleWalletError } from './google-errors.ts';
import { getGoogleIssuer } from './google-issuer-rest.ts';
import { managedDeps } from './google-managed-deps.ts';
import { type PlatformAccess, platformAccess } from './google-platform-access.ts';
import { claimIssuer } from './issuer-claims.ts';
import { enqueue, GOOGLE, MODE, managedTargetId, runDto, TARGET } from './issuer-provision.ts';
import { systemResumeRun } from './repo-google-managed.ts';

/** A platform admin finishes a parked run with an issuer made in the Console and shared with PassBook. */
export async function completeManualIssuer(
  ctx: ServiceContext,
  input: {
    orgId: string;
    brandId?: string | null;
    issuerId: string;
    adminId: string | null;
    keyId?: string;
  },
): Promise<GoogleIssuerRun> {
  const db = ctx.env.DB;
  const open = await findOpenRun(
    db,
    TARGET,
    managedTargetId(input.orgId, input.brandId ?? null),
    'provision',
  );
  if (
    !open ||
    open.org_id !== input.orgId ||
    open.state !== 'waiting' ||
    open.waiting_for !== 'google_manual_issuer'
  )
    throw new ConflictError(
      'No issuer is waiting for this organization.',
      'WALLET_ISSUER_NOT_WAITING',
    );
  const access = await platformAccess(ctx, MODE);
  await assertShared(access, input.issuerId);
  await claimIssuer(ctx, {
    issuerId: input.issuerId,
    orgId: input.orgId,
    brandId: input.brandId ?? null,
    origin: 'manual',
    owned: false,
  });
  await patchRunRef(db, open.id, { issuerId: input.issuerId, how: 'manual' }, ctx.clock.now());
  if (await systemResumeRun(db, open.id, ctx.clock.now())) await enqueue(ctx, open.id);
  await recordAudit(ctx, {
    actorType: input.keyId ? 'api_key' : 'user',
    actorId: input.keyId ?? input.adminId,
    orgId: input.orgId,
    action: 'wallet.google_issuer_entered',
    targetType: 'org',
    targetId: input.orgId,
    detail: {
      runId: open.id,
      issuerId: input.issuerId,
      ...(input.keyId ? { via: 'api' } : {}),
    },
  });
  const run = await getRun(db, open.id, GOOGLE);
  if (!run) throw new NotFoundError();
  return runDto(run);
}

/** The issuer must be one PassBook's service account can act for. */
async function assertShared(access: PlatformAccess, issuerId: string): Promise<void> {
  try {
    await getGoogleIssuer(
      { accessToken: access.accessToken, fetcher: managedDeps().fetcher() },
      issuerId,
    );
  } catch (error) {
    if (
      error instanceof GoogleWalletError &&
      (error.code === 'forbidden' || error.code === 'not_found')
    )
      throw new ValidationError(
        `Share this issuer with ${access.credentials.serviceAccountEmail} first.`,
        [],
        'GOOGLE_ISSUER_NOT_SHARED',
      );
    throw error;
  }
}
