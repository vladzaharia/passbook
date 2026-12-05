// BL15 T8: the wallet state on pass detail names states only, never key material.
import { beforeAll, describe, expect, it } from 'vitest';
import { RollingWalletStateSchema } from '../../../shared/contracts/rolling-wallets.ts';
import { kit, setupActionFixture, tpl } from '../scan/act-test-fixtures.ts';
import { seedRolling } from '../wallet-providers/rolling-google-test-fixtures.ts';
import { googleRollingKey } from './rolling-emit.ts';
import { rollingWalletState } from './rolling-wallets.ts';

beforeAll(setupActionFixture);

describe('rolling wallet state', () => {
  it('is null for a pass that does not roll', async () => {
    const pass = await kit.scanPass(tpl);
    expect(await rollingWalletState(kit.ctx, { id: pass.id, orgId: pass.orgId })).toBeNull();
  });

  it('reports states in the strict shape and carries no key, step, handle or value', async () => {
    const pass = await seedRolling(kit, (await kit.scanPass(tpl)).id, 300);
    const state = await rollingWalletState(kit.ctx, pass);
    expect(RollingWalletStateSchema.parse(state)).toEqual(state);
    expect(state?.intervalS).toBe(300);
    expect(state?.wallets.map((w) => [w.wallet, w.state])).toEqual([
      ['google', 'not_saved'],
      ['apple', 'not_saved'],
      ['samsung', 'off'],
    ]);
    const g = await googleRollingKey(kit.ctx, pass);
    const dump = JSON.stringify(state);
    expect(dump).not.toContain(g?.keyHex ?? 'none');
    expect(dump).not.toContain(g?.handle ?? 'none');
    expect(Object.keys(state as object).sort()).toEqual(['intervalS', 'wallets']);
    expect(RollingWalletStateSchema.safeParse({ ...state, key: 'x' }).success).toBe(false);
  });
});
