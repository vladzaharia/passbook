import { grant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import type { Principal } from '../../platform/authority-principal.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { CREDENTIAL_TABLES } from './repo-credentials.ts';
import { mapWalletWriteError } from './wallet-write-errors.ts';

/** Was any managed Google issuer of this (org, brand) ever retired? Retirement is final for the brand. */
export async function googleIssuerRetired(
  db: D1Database,
  orgId: string,
  brandId: string | null,
): Promise<boolean> {
  const row = await first<{ id: string }>(
    db,
    `SELECT id FROM wallet_credentials WHERE scope = 'org' AND org_id = ? AND provider = 'google'
       AND provenance = 'managed' AND brand_id IS ? AND retired_at IS NOT NULL LIMIT 1`,
    [orgId, brandId],
  );
  return row !== null;
}

/**
 * Sets `retired_at` once on a managed, unrevoked org Google issuer, in the caller's tenant grant, with its
 * audit row in the same batch. Returns the stored time.
 */
export async function retireGoogleIssuer(
  ctx: ServiceContext,
  by: {
    principal: Principal;
    checks: Check[];
    actorType: 'user' | 'api_key';
    actorId: string | null;
  },
  issuer: { orgId: string; credentialId: string; brandId: string | null },
): Promise<number> {
  const { credentialId } = issuer;
  const now = ctx.clock.now();
  const g = grant(ctx, {
    purpose: 'org_mode.wallet.issuer_retire',
    principal: by.principal,
    tables: CREDENTIAL_TABLES,
    codes: { config: 'WALLET_ACCOUNT_CONFLICT' },
    checks: by.checks,
  });
  g.update('wallet_credentials', {
    set: { retired_at: now, updated_at: now },
    where: {
      id: credentialId,
      scope: 'org',
      provider: 'google',
      provenance: 'managed',
      revoked_at: null,
      retired_at: null,
    },
    require: 'one',
  });
  g.audit({
    at: now,
    orgId: issuer.orgId,
    actorType: by.actorType,
    actorId: by.actorId,
    action: 'wallet.google_issuer_retired',
    targetType: 'org',
    targetId: issuer.orgId,
    requestId: ctx.requestId,
    ipPrefix: null,
    detail: JSON.stringify({ credentialId, brandId: issuer.brandId }),
  });
  try {
    await g.commit();
  } catch (error) {
    throw mapWalletWriteError(error);
  }
  return now;
}
