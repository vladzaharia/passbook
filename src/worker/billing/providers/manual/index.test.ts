import { describe, expect, it, vi } from 'vitest';
import { runProviderConformance } from '../../conformance.ts';
import { ProviderRejected } from '../../errors.ts';
import manual from './index.ts';

const env = {
  fetch: vi.fn(() => {
    throw new Error('manual makes no network calls');
  }),
  secret: () => undefined,
  log: {
    debug() {},
    info() {},
    warn() {},
    error() {},
    child() {
      return this;
    },
  },
};

runProviderConformance('manual', { definition: manual, env, now: 1_800_000_000_000 });

describe('manual provider', () => {
  const provider = manual.create(env);
  const c = { now: 1, idempotencyKey: 'k' };

  it('derives deterministic ids', async () => {
    expect(
      (
        await provider.syncCustomer(c, {
          orgId: 'o1',
          revision: 1,
          currency: 'usd',
          name: 'n',
          email: null,
          country: null,
          taxId: null,
          remoteCustomerId: null,
        })
      ).remoteCustomerId,
    ).toBe('man_cus_o1');
    const inv = await provider.finalizeInvoice(c, { remoteInvoiceId: 'x', statementId: 's1' });
    expect(inv).toMatchObject({ remoteInvoiceId: 'man_inv_s1', status: 'awaiting_admin' });
  });

  it('refuses a negative total', async () => {
    await expect(
      provider.submitStatement(c, {
        statementId: 's',
        orgId: 'o',
        revision: 1,
        remoteCustomerId: 'c',
        currency: 'usd',
        periodStart: 0,
        periodEnd: 1,
        lines: [{ seq: 1, kind: 'credit', description: 'c', quantity: 1, amountMinor: -5 }],
        totalMinor: -5,
      }),
    ).rejects.toBeInstanceOf(ProviderRejected);
  });
});
