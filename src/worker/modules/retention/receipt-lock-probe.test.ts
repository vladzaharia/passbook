import { beforeAll, describe, expect, it, vi } from 'vitest';
import { dailyReceiptLockProbe, LOCK_PROBE_KEY } from './receipt-lock-probe.ts';
import { type RetentionKit, retentionKit } from './retention-test-fixtures.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
});

describe('receipt lock probe', () => {
  it('fails with a stable code when the canary can be overwritten', async () => {
    await expect(dailyReceiptLockProbe(rk.kit.ctx)).rejects.toMatchObject({
      code: 'RETENTION_RECEIPT_LOCK_MISSING',
    });
  });

  it('passes when the overwrite is refused', async () => {
    const put = vi.spyOn(rk.kit.env.BUCKET, 'put').mockRejectedValue(new Error('object is locked'));
    try {
      await expect(dailyReceiptLockProbe(rk.kit.ctx)).resolves.toBeUndefined();
      expect(put).toHaveBeenCalledWith(LOCK_PROBE_KEY, expect.any(String), expect.anything());
    } finally {
      put.mockRestore();
    }
  });
});
