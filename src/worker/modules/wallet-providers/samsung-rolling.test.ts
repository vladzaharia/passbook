// BL15 T6: a rolling pass has no Samsung card: nothing is sent, the failure is classified and not retried.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMockWallets } from '../../../../test/mock-wallets/index.ts';
import { all, first } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { updatePass } from '../passes/service.ts';
import { setupSamsungCallbacks } from './callbacks-test-fixtures.ts';
import { issueWalletOffer, listWalletOffers } from './offers.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { seedRolling } from './rolling-google-test-fixtures.ts';
import { drainWalletProviderSync } from './sync.ts';

beforeAll(() => setWalletProvidersEnabledForTest(true));
afterEach(() => vi.unstubAllGlobals());

const system = { type: 'system', id: null } as const;

describe('samsung and a rolling pass', () => {
  it('sends nothing and does not retry', async () => {
    const t = await setupSamsungCallbacks();
    const mock = createMockWallets();
    const sent: string[] = [];
    let rolling = false;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (rolling) sent.push(url.href);
      const { redirect: _r, signal: _s, ...rest } = init ?? {};
      return mock.handle(new Request(`http://mock.test${url.pathname}`, rest));
    });
    const logged: Array<[string, Record<string, unknown>]> = [];
    const warn = (event: string, fields: Record<string, unknown>) => logged.push([event, fields]);
    const ctx = { ...jobCtxOf(t.kit), log: { ...t.kit.ctx.log, warn } } as ReturnType<
      typeof jobCtxOf
    >;
    const added = await t.call({
      method: 'POST',
      token: await t.token({ method: 'POST' }),
      query: '?cc2=gb&event=ADDED',
    });
    expect(added.status).toBe(200);
    await drainWalletProviderSync(ctx);
    await drainWalletProviderSync(ctx);
    rolling = true;
    const done = async () =>
      (
        await all<{ state: string }>(
          t.kit.env.DB,
          "SELECT state FROM wallet_provider_instance_operations WHERE state = 'succeeded'",
        )
      ).length;
    const before = await done();
    await seedRolling(t.kit, t.pass.id);
    await updatePass(
      ctx,
      system,
      t.pass.id,
      { input: { memberName: 'Edited Member' } },
      { scope: null },
    );
    await drainWalletProviderSync(ctx);
    await drainWalletProviderSync(ctx);
    expect(logged).toContainEqual([
      'wallet.samsung_rolling_refused',
      expect.objectContaining({ code: 'ROLLING_WALLET_UNAVAILABLE' }),
    ]);
    expect(sent).toEqual([]);
    expect(await done()).toBe(before);
    expect(
      await first(
        t.kit.env.DB,
        "SELECT 1 FROM wallet_provider_instance_operations WHERE state = 'retry'",
      ),
    ).toBeNull();
  });

  it('lists no Samsung offer and answers an issue with the same 404 as an unknown pass', async () => {
    const t = await setupSamsungCallbacks();
    const samsung = async () =>
      (await listWalletOffers(t.kit.ctx, t.pass.id)).filter((o) => o.provider === 'samsung');
    expect(await samsung()).not.toEqual([]);
    const unknown = await issueWalletOffer(t.kit.ctx, 'no-such-token', 'samsung').catch((e) => e);
    await seedRolling(t.kit, t.pass.id);
    expect(await samsung()).toEqual([]);
    const refused = await issueWalletOffer(t.kit.ctx, t.pass.downloadToken, 'samsung').catch(
      (e) => e,
    );
    expect(refused).toMatchObject({ status: 404, code: unknown.code });
    expect(refused.message).toBe(unknown.message);
  });
});
