// Every cell is released, so an org with no enrolment must cost nothing: no snapshot read, no token decrypt.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installKeysetTestEnv } from '../../../../test/helpers/credential-keyset.ts';
import { bundleWalletProviders } from '../bundles/wallet-links.ts';
import * as keyset from '../passes/credential-keyset.ts';
import { listWalletOffers } from './offers.ts';
import { setRuntimeAccountCheckForTest } from './offers-eligibility.ts';
import { setupWalletOfferKit } from './offers-test-fixtures.ts';
import { setWalletReleaseForTest } from './provider-policy.ts';

vi.mock('../passes/credential-keyset.ts', async (original) => {
  const actual = await original<typeof import('../passes/credential-keyset.ts')>();
  return { ...actual, requireCredentialRefKeyset: vi.fn(actual.requireCredentialRefKeyset) };
});

const testEnv = installKeysetTestEnv();
const undo: Array<() => void> = [];
afterEach(() => {
  for (const u of undo.splice(0)) u();
  vi.restoreAllMocks();
});

describe('wallet offers for an org with no enrolment', () => {
  it('reads no snapshot, for the list and for a bundle member', async () => {
    const f = await setupWalletOfferKit({
      google: 'absent',
      samsung: 'absent',
      db: (await testEnv()).DB,
    });
    undo.push(setWalletReleaseForTest('released'));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const spy = vi.mocked(keyset.requireCredentialRefKeyset);
    spy.mockClear();
    expect(await listWalletOffers(f.kit.ctx, f.pass.id)).toEqual([]);
    expect(await bundleWalletProviders(f.kit.ctx, f.pass)).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('still lists the offers of an enrolled org', async () => {
    const f = await setupWalletOfferKit({
      google: 'absent',
      samsung: 'published',
      db: (await testEnv()).DB,
    });
    undo.push(
      setWalletReleaseForTest('released'),
      setRuntimeAccountCheckForTest(async () => {}),
    );
    const spy = vi.mocked(keyset.requireCredentialRefKeyset);
    spy.mockClear();
    expect((await listWalletOffers(f.kit.ctx, f.pass.id)).map((o) => o.provider)).toEqual([
      'samsung',
    ]);
    expect(spy).toHaveBeenCalled();
  });
});
