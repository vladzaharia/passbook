import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { reconcileWalletInstance } from './lifecycle.ts';
import { getInstanceById } from './repo-instance.ts';
import { claimRevokeRetry, listStrandedRevokes, stopRevokeRetry } from './repo-revoke-retry.ts';

/** Instances handled per run; the rest wait for the next minute. */
export const REVOKE_RETRY_BATCH = 20;
/** Days the daily phase runs before the sweep stops re-requesting. */
export const REVOKE_RETRY_DAILY_DAYS = 30;
/** Re-requests per revoke cycle: after 1 hour, after 6 more, then once a day for 30 days. */
export const MAX_REVOKE_RETRIES = 2 + REVOKE_RETRY_DAILY_DAYS;

const HOUR = 3_600_000;

/** The wait after re-request number `attempt` before the next one. */
export function revokeRetryDelay(attempt: number): number {
  return attempt <= 1 ? 6 * HOUR : 24 * HOUR;
}

/**
 * A revoke that ended `failed` (a permanent error, or its attempts used up, rate limiting included) is requested
 * again on a bounded schedule. Each round is claimed and its next time stored before anything is sent, whatever the
 * outcome, so a blocked instance moves to the back. The revoke is not forced: a pass that is active again gets its
 * update instead, which takes the instance out of `revoking`. After the last round the sweep stops and logs once; the
 * instance stays `revoking`, so the health view keeps counting it.
 */
export async function sweepStrandedRevokes(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const stranded = await listStrandedRevokes(db, now, REVOKE_RETRY_BATCH);
  if (stranded.length === 0) return;
  try {
    await requireCredentialRefKeyset(db, ctx.env);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    ctx.log.error('wallet.revoke_retry_keyset_unavailable', { code: error.code });
    return;
  }
  for (const item of stranded) {
    const fields = { orgId: item.orgId, provider: item.provider, attempts: item.attempts };
    if (item.attempts >= MAX_REVOKE_RETRIES) {
      if (await stopRevokeRetry(db, { ...item, now }))
        ctx.log.error('wallet.revoke_retry_stopped', {
          code: 'WALLET_REVOKE_ABANDONED',
          ...fields,
        });
      continue;
    }
    const attempt = item.attempts + 1;
    const nextAt = now + revokeRetryDelay(attempt);
    if (!(await claimRevokeRetry(db, { ...item, attempt, nextAt }))) continue;
    try {
      const instance = await getInstanceById(db, item);
      if (!instance) continue;
      const result = await reconcileWalletInstance(
        ctx,
        instance,
        undefined,
        false,
        undefined,
        attempt,
      );
      if (result === 'scheduled' || result === 'unchanged')
        ctx.log.info('wallet.revoke_retry', { code: 'WALLET_REVOKE_RETRIED', ...fields, result });
      else
        ctx.log.warn('wallet.revoke_retry_blocked', {
          code: 'WALLET_REVOKE_RETRY_BLOCKED',
          ...fields,
          result,
        });
    } catch (error) {
      ctx.log.error('wallet.revoke_retry_failed', {
        code: 'WALLET_REVOKE_RETRY_FAILED',
        ...fields,
        error: error instanceof AppError ? error.code : 'unexpected',
      });
    }
  }
}
