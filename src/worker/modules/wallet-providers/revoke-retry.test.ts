import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { WalletInstance } from './instance-types.ts';
import { sweepStrandedRevokes } from './revoke-retry.ts';
import type { StrandedRevoke } from './revoke-retry-repo.ts';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  reconcile: vi.fn(),
  instance: vi.fn(),
}));
vi.mock('./revoke-retry-repo.ts', () => ({ listStrandedRevokes: mocks.list }));
vi.mock('./lifecycle.ts', () => ({ reconcileWalletInstance: mocks.reconcile }));
vi.mock('./repo-instance.ts', () => ({ getInstanceById: mocks.instance }));
vi.mock('../passes/credential-keyset.ts', () => ({ requireCredentialRefKeyset: async () => {} }));

const row: StrandedRevoke = {
  instanceId: 'i1',
  orgId: 'o1',
  mode: 'live',
  provider: 'google',
  failures: 1,
};
let now = 0;
const logged: { code?: string }[] = [];
const ctx = {
  env: { DB: {} },
  clock: { now: () => now },
  log: {
    error: (_n: string, f: { code?: string }) => logged.push(f),
    info: () => {},
    warn: () => {},
  },
} as unknown as ServiceContext;

beforeEach(() => {
  vi.resetAllMocks();
  logged.length = 0;
  now = 1_000_000;
  mocks.instance.mockResolvedValue({ id: 'i1' } as WalletInstance);
  mocks.reconcile.mockResolvedValue('scheduled');
});

describe('stranded revoke sweep', () => {
  it('asks only for revokes whose backoff has passed, in a bounded batch', async () => {
    mocks.list.mockResolvedValue([]);
    await sweepStrandedRevokes(ctx);
    expect(mocks.list).toHaveBeenCalledWith(ctx.env.DB, 1_000_000, 20);
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it('requests the revoke again, forced, and logs a stable code', async () => {
    mocks.list.mockResolvedValue([row]);
    await sweepStrandedRevokes(ctx);
    expect(mocks.reconcile).toHaveBeenCalledWith(ctx, { id: 'i1' }, undefined, true);
    expect(logged.map((l) => l.code)).toEqual(['WALLET_REVOKE_STRANDED']);
  });

  it('keeps going and logs an error code when one instance throws', async () => {
    mocks.list.mockResolvedValue([row, { ...row, instanceId: 'i2' }]);
    mocks.reconcile.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce('scheduled');
    await sweepStrandedRevokes(ctx);
    expect(mocks.reconcile).toHaveBeenCalledTimes(2);
    expect(logged.map((l) => l.code)).toEqual([
      'WALLET_REVOKE_RETRY_FAILED',
      'WALLET_REVOKE_STRANDED',
    ]);
  });
});
