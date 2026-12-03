import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dailyReceiptLockProbe, LOCK_PROBE_KEY } from './receipt-lock-probe.ts';
import { type RetentionKit, retentionKit } from './retention-test-fixtures.ts';

let rk: RetentionKit;
beforeEach(async () => {
  rk = await retentionKit();
});

describe('receipt lock probe', () => {
  it('fails with a stable code when the canary can be overwritten', async () => {
    await expect(dailyReceiptLockProbe(rk.kit.ctx)).rejects.toThrow(
      /RETENTION_RECEIPT_LOCK_MISSING/,
    );
  });

  it('passes when R2 refuses the overwrite as locked', async () => {
    await rk.kit.env.BUCKET.put(LOCK_PROBE_KEY, '{}');
    const put = vi.spyOn(rk.kit.env.BUCKET, 'put');
    put.mockRejectedValue(
      new Error(
        'put: Object is protected by a bucket lock rule and cannot be modified or deleted. (10069)',
      ),
    );
    try {
      await expect(dailyReceiptLockProbe(rk.kit.ctx)).resolves.toBeUndefined();
      expect(put).toHaveBeenCalledWith(LOCK_PROBE_KEY, expect.any(String), expect.anything());
    } finally {
      put.mockRestore();
    }
  });

  it('fails on any other error instead of reading it as a lock', async () => {
    await rk.kit.env.BUCKET.put(LOCK_PROBE_KEY, '{}');
    const put = vi.spyOn(rk.kit.env.BUCKET, 'put');
    put.mockRejectedValue(new Error('service unavailable (503)'));
    try {
      await expect(dailyReceiptLockProbe(rk.kit.ctx)).rejects.toThrow('service unavailable');
    } finally {
      put.mockRestore();
    }
  });

  it('does not read 10054 (client disconnected) as a lock', async () => {
    await rk.kit.env.BUCKET.put(LOCK_PROBE_KEY, '{}');
    const put = vi.spyOn(rk.kit.env.BUCKET, 'put');
    put.mockRejectedValue(new Error('put: client disconnected before request completed (10054)'));
    try {
      await expect(dailyReceiptLockProbe(rk.kit.ctx)).rejects.toThrow('client disconnected');
    } finally {
      put.mockRestore();
    }
  });
});
