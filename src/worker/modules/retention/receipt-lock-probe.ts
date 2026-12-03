// Daily canary for the R2 lock on `retention/receipts/`: receipt tamper-evidence relies on it, and only provisioning
// checked it. The canary is written once, then overwritten; a lock refuses the overwrite.
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

export const LOCK_PROBE_KEY = 'retention/receipts/_lock-probe/canary.json';

/** Daily hook `retention.receipt_lock`: fails with `RETENTION_RECEIPT_LOCK_MISSING` when the canary can be overwritten. */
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
    ctx.log.info('retention.receipt_lock_ok', { error });
    return;
  }
  ctx.log.error('retention.receipt_lock_missing', { code: 'RETENTION_RECEIPT_LOCK_MISSING' });
  throw new ConflictError(
    'The receipt bucket lock is missing: add it (docs/operations.md, Receipt lock).',
    'RETENTION_RECEIPT_LOCK_MISSING',
  );
}
