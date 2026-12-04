// W16-01: an accepted reissue is on the audit log with its copy count even when the queue refuses the job.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import * as startOrg from '../operations/start-org.ts';
import { fixture, restore, tokenOf } from './google-runtime-test-fixtures.ts';
import { issueWalletOffer } from './offers.ts';
import { drainWalletProviderSync } from './sync.ts';
import { startWalletReissue } from './wallet-reissue.ts';

afterEach(() => {
  for (const undo of restore.splice(0).reverse()) undo();
  vi.restoreAllMocks();
});

const audits = (db: D1Database, orgId: string) =>
  all<{ detail: string }>(
    db,
    "SELECT detail FROM audit_log WHERE org_id = ? AND action = 'wallet.reissue'",
    [orgId],
  );

describe('wallet reissue audit', () => {
  it('records the request with its count before the job is queued, and keeps it when the queue throws', async () => {
    const { f } = await fixture();
    await issueWalletOffer(f.kit.ctx, await tokenOf(f), 'google');
    const ctx = jobCtxOf(f.kit);
    await drainWalletProviderSync(ctx);
    const orgId = f.kit.org.id;
    vi.spyOn(ctx.env.JOBS, 'send').mockRejectedValue(new Error('queue down'));

    await expect(
      startWalletReissue(
        ctx,
        { orgId, mode: 'live', provider: 'google' },
        { actor: { type: 'system', id: null }, audit: true },
      ),
    ).rejects.toThrow('queue down');

    const rows = await audits(ctx.env.DB, orgId);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.detail ?? '{}')).toMatchObject({
      provider: 'google',
      instances: 1,
      requested: true,
    });
  });

  it('writes a second row naming the code when the operation is not started', async () => {
    const { f } = await fixture();
    await issueWalletOffer(f.kit.ctx, await tokenOf(f), 'google');
    const ctx = jobCtxOf(f.kit);
    await drainWalletProviderSync(ctx);
    vi.spyOn(startOrg, 'tryStartOrgOperation').mockResolvedValue(null);

    await startWalletReissue(
      ctx,
      { orgId: f.kit.org.id, mode: 'live', provider: 'google' },
      { actor: { type: 'system', id: null }, audit: true },
    );

    const rows = (await audits(ctx.env.DB, f.kit.org.id)).map((r) => JSON.parse(r.detail));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ requested: true, instances: 1 });
    expect(rows[1]).toEqual({
      provider: 'google',
      templateId: null,
      refused: 'OPERATION_START_FAILED',
    });
  });

  it('records nothing for a retry', async () => {
    const { f } = await fixture();
    const ctx = jobCtxOf(f.kit);
    await startWalletReissue(
      ctx,
      { orgId: f.kit.org.id, mode: 'live', provider: 'google' },
      { actor: { type: 'system', id: null } },
    );
    expect(await audits(ctx.env.DB, f.kit.org.id)).toHaveLength(0);
  });
});
