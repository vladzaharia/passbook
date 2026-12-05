// BL15 T7: a rolling Google pass adds its seed and interval to the upsert request key; no other key moves.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { WalletInstance } from './instance-types.ts';
import type { WalletPassSnapshot } from './repo-instance.ts';

const mocks = vi.hoisted(() => ({
  provider: 'google',
  queue: vi.fn(),
  fingerprint: vi.fn(),
}));
vi.mock('./account-service.ts', () => ({
  getWalletProviderReadiness: async () => ({ accountId: 'a', state: 'configured', revision: 1 }),
}));
vi.mock('./instance.ts', () => ({ queueWalletOperation: mocks.queue }));
vi.mock('./projection-service.ts', () => ({
  getApprovedProjection: async () => ({
    release: { id: 'rel', accountId: 'a', accountEpoch: 1, providerIdentityHash: 'h' },
    projection: { provider: mocks.provider },
  }),
}));
vi.mock('./repo-projection.ts', () => ({
  getProjectionRetirementMetadata: async () => ({
    id: 'rel',
    accountId: 'a',
    orgId: 'o',
    mode: 'live',
    provider: mocks.provider,
    templateId: 't',
    adapterRevision: 1,
    policyRevision: 1,
    providerIdentityHash: 'h',
  }),
}));
vi.mock('./repo-instance.ts', () => ({
  readAccountEpoch: async () => 1,
  getInstanceById: async () => null,
}));
vi.mock('./repo-sync-targets.ts', () => ({ samsungSyncCountryHints: async () => [] }));
vi.mock('./lifecycle-boundary.ts', () => ({
  walletBoundaries: async () => [],
  boundaryPhase: () => 0,
}));
vi.mock('./rolling-google.ts', () => ({ googleRollingFingerprint: mocks.fingerprint }));

import { scheduleInstance } from './lifecycle-instance-schedule.ts';

const ctx = {
  env: { DB: {} },
  clock: { now: () => 1000 },
  ids: { id: () => 'op' },
} as unknown as ServiceContext;
const pass = {
  passId: 'p',
  orgId: 'o',
  mode: 'live',
  templateId: 't',
  templateVersion: 'v',
  passVersion: 1,
  passRevision: 1,
  passRowVersion: 1,
  lifecycleGeneration: 0,
  credentialGeneration: 1,
  issuingReleaseId: 'apple',
  status: 'active',
  removedAt: null,
  deletedAt: null,
  quarantined: 0,
} as unknown as WalletPassSnapshot;
const instance = (provider: string) =>
  ({
    id: 'i',
    passId: 'p',
    orgId: 'o',
    mode: 'live',
    provider,
    accountId: 'a',
    identityProjectionReleaseId: 'rel',
    credentialGeneration: 1,
    lifecycle: 'active',
    desiredVersion: 1,
  }) as unknown as WalletInstance;

async function keyFor(provider: string, kind: 'upsert' | 'revoke' = 'upsert') {
  mocks.queue.mockClear();
  mocks.provider = provider;
  await scheduleInstance(ctx, instance(provider), pass, kind);
  const call = mocks.queue.mock.calls[0] as [unknown, { requestKey: string }];
  return call[1].requestKey;
}

beforeEach(() => {
  mocks.queue.mockResolvedValue({ id: 'op', version: 2, state: 'pending' });
  mocks.fingerprint.mockReset();
  mocks.fingerprint.mockResolvedValue(null);
});

describe('lifecycle request key and rolling', () => {
  it('a Google upsert key moves with the rolling seed and interval, and only then', async () => {
    const plain = await keyFor('google');
    expect(await keyFor('google')).toBe(plain);
    mocks.fingerprint.mockResolvedValue('r:600:1');
    const rolled = await keyFor('google');
    expect(rolled).not.toBe(plain);
    mocks.fingerprint.mockResolvedValue('r:600:2');
    expect(await keyFor('google')).not.toBe(rolled);
    mocks.fingerprint.mockResolvedValue('r:900:1');
    expect(await keyFor('google')).not.toBe(rolled);
  });

  it('leaves Samsung and revoke keys alone and never reads the fingerprint for them', async () => {
    const samsung = await keyFor('samsung');
    const revoke = await keyFor('google', 'revoke');
    mocks.fingerprint.mockClear();
    mocks.fingerprint.mockResolvedValue('r:600:1');
    expect(await keyFor('samsung')).toBe(samsung);
    expect(await keyFor('google', 'revoke')).toBe(revoke);
    expect(mocks.fingerprint).not.toHaveBeenCalled();
  });
});
