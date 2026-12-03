// Daily canary for the R2 lock on `retention/receipts/`: receipt tamper-evidence relies on it, and only provisioning
// checked it. The canary is written once, then overwritten; a lock refuses the overwrite.
import type { ServiceContext } from '../../platform/service-context.ts';

export const LOCK_PROBE_KEY = 'retention/receipts/_lock-probe/canary.json';

/** R2 refuses an overwrite under an object lock with code 10054 or an "object is locked" message. */
const isLockRefusal = (error: unknown): boolean => {
  const text = error instanceof Error ? error.message : String(error);
  return /\b10054\b|object is locked|locked by a bucket lock/i.test(text);
};

/** Daily hook `retention.receipt_lock`: logs and fails with `RETENTION_RECEIPT_LOCK_MISSING` (cron only, not an API error) when the canary can be overwritten. */
export async function dailyReceiptLockProbe(ctx: ServiceContext): Promise<void> {
  const bucket = ctx.env.BUCKET;
  if (!(await bucket.head(LOCK_PROBE_KEY))) {
    await bucket.put(LOCK_PROBE_KEY, JSON.stringify({ at: ctx.clock.now() }), {
      httpMetadata: { contentType: 'application/json' },
    });
  }
  try {
    await bucket.put(LOCK_PROBE_KEY, JSON.stringify({ at: ctx.clock.now() }), {
      httpMetadata: { contentType: 'application/json' },
    });
  } catch (error) {
    if (isLockRefusal(error)) {
      ctx.log.info('retention.receipt_lock_ok', {});
      return;
    }
    ctx.log.error('retention.receipt_lock_unknown', {
      code: 'RETENTION_RECEIPT_LOCK_UNKNOWN',
      error,
    });
    throw error;
  }
  ctx.log.error('retention.receipt_lock_missing', { code: 'RETENTION_RECEIPT_LOCK_MISSING' });
  throw new Error(
    'RETENTION_RECEIPT_LOCK_MISSING: the receipt bucket lock is missing; add it (docs/operations.md, Receipt lock).',
  );
}
