// Bulk unvoid reaches the Google object the way single unvoid does (lifecycle-parity-google.test.ts).
import { afterEach, expect, it, vi } from 'vitest';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { bulkPassAction } from '../passes/bulk-actions.ts';
import { voidPass } from '../passes/service.ts';
import { fixture, mock, restore, tokenOf } from './google-runtime-test-fixtures.ts';
import { issueWalletOffer } from './offers.ts';
import { drainWalletProviderSync } from './sync.ts';

afterEach(() => {
  for (const undo of restore.splice(0).reverse()) undo();
  vi.unstubAllGlobals();
});

it('bulk unvoid: PATCH active with the voided message gone', async () => {
  const { f } = await fixture();
  await issueWalletOffer(f.kit.ctx, await tokenOf(f), 'google');
  const jobCtx = jobCtxOf(f.kit);
  const system = { type: 'system', id: null } as const;
  const scope = { orgId: f.kit.org.id, mode: 'live', principal: 'session' } as const;
  await voidPass(jobCtx, system, f.pass.id, scope);
  await drainWalletProviderSync(jobCtx);
  const result = await bulkPassAction(
    jobCtx,
    system,
    { action: 'unvoid', ids: [f.pass.id] },
    scope,
  );
  expect(result).toEqual({ done: 1, skipped: [] });
  await drainWalletProviderSync(jobCtx);
  expect([...mock.google.genericObject.values()][0]).toMatchObject({
    state: 'ACTIVE',
    messages: [],
  });
});
