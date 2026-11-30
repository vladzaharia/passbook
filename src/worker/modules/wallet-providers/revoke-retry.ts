import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { reconcileWalletInstance } from './lifecycle.ts';
import { getInstanceById } from './repo-instance.ts';
import { listStrandedRevokes } from './revoke-retry-repo.ts';

/** Instances re-requested per run; the rest wait for the next minute. */
export const REVOKE_RETRY_BATCH = 20;

/**
 * A revoke that ended `failed` (a permanent error, or 8 attempts) is requested again, after 1 hour, then 6,
 * then every day, until it succeeds. The instance stays `revoking` meanwhile, so it stays in the health count.
 */
export async function sweepStrandedRevokes(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  const stranded = await listStrandedRevokes(db, ctx.clock.now(), REVOKE_RETRY_BATCH);
  if (stranded.length === 0) return;
  try {
    await requireCredentialRefKeyset(db, ctx.env);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    ctx.log.error('wallet.revoke_retry_keyset_unavailable', { code: error.code });
    return;
  }
  for (const item of stranded) {
    try {
      const instance = await getInstanceById(db, item);
      if (!instance) continue;
      const result = await reconcileWalletInstance(ctx, instance, undefined, true);
      ctx.log.error('wallet.revoke_retry', {
        code: 'WALLET_REVOKE_STRANDED',
        orgId: item.orgId,
        provider: item.provider,
        failures: item.failures,
        result,
      });
    } catch {
      ctx.log.error('wallet.revoke_retry_failed', {
        code: 'WALLET_REVOKE_RETRY_FAILED',
        orgId: item.orgId,
        provider: item.provider,
      });
    }
  }
}
