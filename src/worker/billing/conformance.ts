import { describe, expect, it, vi } from 'vitest';
import { BillingInboundEventSchema } from '../../shared/contracts/billing-provider.ts';
import {
  ProviderConflict,
  ProviderRejected,
  ProviderUnavailable,
  WebhookSignatureInvalid,
} from './errors.ts';
import { mintVerifiedInbound } from './inbound-token.ts';
import type {
  BillingProvider,
  BillingProviderDefinition,
  ProviderCall,
  ProviderEnv,
  RawInbound,
  StatementSubmission,
} from './provider.ts';
import { PROVIDER_ID } from './provider.ts';

export type FaultKind = 'timeout' | '500' | '429' | '400' | '409';

export interface WebhookFixtures {
  /** A correctly signed delivery. */
  valid(now: number): RawInbound;
  /** The same delivery with a changed body, a wrong secret, or an old timestamp. */
  tampered(now: number): RawInbound;
  wrongSecret(now: number): RawInbound;
  stale(now: number): RawInbound;
  /** A verified delivery of a type the adapter does not know. */
  unknownType(now: number): RawInbound;
}

export interface ConformanceHarness {
  definition: BillingProviderDefinition;
  env: ProviderEnv;
  /** Fixed time, integer ms. */
  now: number;
  fixtures?: WebhookFixtures;
  /** Makes the next call of `op` hit the given fault through the stubbed fetch. Network adapters only. */
  inject?: (provider: BillingProvider, kind: FaultKind) => Promise<unknown>;
}

const FAULTS: readonly [FaultKind, new (...args: never[]) => Error][] = [
  ['timeout', ProviderUnavailable],
  ['500', ProviderUnavailable],
  ['429', ProviderUnavailable],
  ['400', ProviderRejected],
  ['409', ProviderConflict],
];

function submission(overrides: Partial<StatementSubmission> = {}): StatementSubmission {
  return {
    statementId: 'stmt-conformance',
    orgId: 'org-conformance',
    revision: 1,
    remoteCustomerId: 'cus-conformance',
    currency: 'usd',
    periodStart: 1_700_000_000_000,
    periodEnd: 1_702_600_000_000,
    lines: [
      { seq: 1, kind: 'plan', description: 'Plan', quantity: 1, amountMinor: 5000 },
      { seq: 2, kind: 'credit', description: 'Credit', quantity: 1, amountMinor: -1000 },
    ],
    totalMinor: 4000,
    ...overrides,
  };
}

async function rejects(promise: Promise<unknown>, ctor: new (...args: never[]) => Error) {
  await expect(promise).rejects.toBeInstanceOf(ctor);
}

/** Registers the shared adapter tests. Every adapter's `index.test.ts` calls it. */
export function runProviderConformance(name: string, harness: ConformanceHarness): void {
  const { definition, now } = harness;
  const caps = definition.capabilities;
  const provider = definition.create(harness.env);
  const call = (idempotencyKey: string): ProviderCall => ({ now, idempotencyKey });

  describe(`billing provider conformance: ${name}`, () => {
    it('declares a well-formed definition', () => {
      expect(definition.id).toMatch(PROVIDER_ID);
      expect(provider.id).toBe(definition.id);
      expect(provider.capabilities).toEqual(caps);
      for (const flag of [
        'hostedPortal',
        'autoCollect',
        'checkout',
        'webhooks',
        'remoteState',
      ] as const)
        expect(typeof caps[flag]).toBe('boolean');
      expect(caps.currencies).toContain('usd');
    });

    it('syncs a customer idempotently', async () => {
      const input = {
        orgId: 'org-conformance',
        revision: 1,
        currency: 'usd' as const,
        name: 'Org',
        email: null,
        country: null,
        taxId: null,
        remoteCustomerId: null,
      };
      const a = await provider.syncCustomer(call('cust:org-conformance:r1'), input);
      const b = await provider.syncCustomer(call('cust:org-conformance:r1'), input);
      expect(b.remoteCustomerId).toBe(a.remoteCustomerId);
      const c = await provider.syncCustomer(call('cust:org-conformance:r2'), {
        ...input,
        revision: 2,
        remoteCustomerId: a.remoteCustomerId,
      });
      expect(c.remoteCustomerId).toBe(a.remoteCustomerId);
    });

    it('submits a draft whose total equals its lines, credits included', async () => {
      const a = await provider.submitStatement(
        call('stmt:stmt-conformance:r1:submit'),
        submission(),
      );
      const b = await provider.submitStatement(
        call('stmt:stmt-conformance:r1:submit'),
        submission(),
      );
      expect(a.status).toBe('draft');
      expect(a.totalMinor).toBe(4000);
      expect(b.remoteInvoiceId).toBe(a.remoteInvoiceId);
      await expect(
        provider.submitStatement(
          call('stmt:stmt-conformance:r1:submit'),
          submission({ totalMinor: 1 }),
        ),
      ).rejects.toMatchObject({ reason: 'INVALID' });
    });

    it('finalizes to open or awaiting_admin, never paid', async () => {
      const draft = await provider.submitStatement(
        call('stmt:stmt-conformance:r1:submit'),
        submission(),
      );
      const input = { remoteInvoiceId: draft.remoteInvoiceId, statementId: 'stmt-conformance' };
      const a = await provider.finalizeInvoice(call('stmt:stmt-conformance:r1:finalize'), input);
      const b = await provider.finalizeInvoice(call('stmt:stmt-conformance:r1:finalize'), input);
      expect(['open', 'awaiting_admin']).toContain(a.status);
      expect(b).toEqual(a);
    });

    it('voids a draft', async () => {
      const draft = await provider.submitStatement(
        call('stmt:stmt-conformance:r1:submit'),
        submission(),
      );
      const voided = await provider.voidInvoice(call('stmt:stmt-conformance:void'), {
        remoteInvoiceId: draft.remoteInvoiceId,
        statementId: 'stmt-conformance',
      });
      expect(voided.status).toBe('void');
    });

    it('reads remote state only when it is authoritative', async () => {
      const read = call('read');
      const unknown = await provider.getInvoice(read, 'unknown');
      expect(unknown).toBeNull();
      const found = await provider.findInvoiceByStatement(read, {
        statementId: 'stmt-conformance',
        remoteCustomerId: 'cus-conformance',
      });
      const list = await provider.listInvoicesSince(read, { since: 0, cursor: null });
      if (caps.remoteState) {
        await provider.submitStatement(call('stmt:stmt-conformance:r1:submit'), submission());
        expect(found).not.toBeNull();
      } else {
        expect(found).toBeNull();
        expect(list).toEqual({ invoices: [], cursor: null });
      }
    });

    it('answers links by capability', async () => {
      const input = { remoteCustomerId: 'cus-conformance', returnUrl: 'https://example.test/back' };
      for (const [flag, fn] of [
        [caps.hostedPortal, provider.createPortalLink],
        [caps.checkout, provider.createPaymentMethodLink],
      ] as const) {
        if (flag) {
          const link = await fn.call(provider, call('link'), input);
          expect(link.url.startsWith('https:')).toBe(true);
          expect(link.expiresAt).toBeGreaterThan(now);
        } else {
          await expect(fn.call(provider, call('link'), input)).rejects.toMatchObject({
            reason: 'NO_PORTAL',
          });
        }
      }
    });

    it('verifies webhooks only when it declares them', async () => {
      const fixtures = harness.fixtures;
      if (!caps.webhooks) {
        await rejects(
          provider.verifyWebhook(call('hook'), {
            headers: new Headers(),
            body: new Uint8Array(),
            receivedAt: now,
          }),
          WebhookSignatureInvalid,
        );
        expect(
          provider.normalize(
            mintVerifiedInbound({ provider: definition.id, remoteEventId: 'e', payload: {} }),
          ),
        ).toEqual([]);
        return;
      }
      if (!fixtures) throw new Error('webhooks: true needs fixtures');
      const verified = await provider.verifyWebhook(call('hook'), fixtures.valid(now));
      for (const bad of [fixtures.tampered(now), fixtures.wrongSecret(now), fixtures.stale(now)])
        await rejects(provider.verifyWebhook(call('hook'), bad), WebhookSignatureInvalid);
      const token = mintVerifiedInbound({ provider: definition.id, ...verified });
      const events = provider.normalize(token);
      expect(provider.normalize(token)).toEqual(events);
      for (const event of events)
        expect(() => BillingInboundEventSchema.parse(event)).not.toThrow();
      const unknown = await provider.verifyWebhook(call('hook'), fixtures.unknownType(now));
      expect(
        provider.normalize(mintVerifiedInbound({ provider: definition.id, ...unknown })),
      ).toEqual([]);
    });

    it('maps faults to the closed error set', async () => {
      if (!harness.inject) return;
      for (const [kind, expected] of FAULTS)
        await rejects(harness.inject(provider, kind), expected);
    });

    it('takes every timestamp from the call, never the wall clock', async () => {
      const spy = vi.spyOn(Date, 'now').mockImplementation(() => {
        throw new Error('Date.now() called by a provider');
      });
      try {
        await provider.submitStatement(call('stmt:stmt-conformance:r1:submit'), submission());
      } finally {
        spy.mockRestore();
      }
    });
  });
}
