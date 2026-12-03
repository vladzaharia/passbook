import type { BillingInboundEvent } from '../../shared/contracts/billing-provider.ts';
import { WebhookSignatureInvalid } from './errors.ts';
import type {
  BillingProvider,
  BillingProviderDefinition,
  ProviderCall,
  ProviderCapabilities,
} from './provider.ts';

const capabilities: ProviderCapabilities = {
  hostedPortal: false,
  autoCollect: false,
  checkout: true,
  webhooks: true,
  remoteState: false,
  currencies: ['usd'],
};

export interface TestProviderScript {
  /** Every call, in order: `<method>:<idempotency key>`. */
  calls: string[];
  syncCustomer?: (c: ProviderCall) => Promise<{ remoteCustomerId: string }>;
  closeCustomer?: (c: ProviderCall) => Promise<void>;
}

/**
 * A scriptable provider for tests: the webhook is signed when `x-test-signature` is `ok`, and its JSON body
 * `{ id, events }` carries the normalized events. Never part of the generated registry.
 */
export function testProvider(id: string, script: TestProviderScript): BillingProviderDefinition {
  const unused = async (): Promise<never> => {
    throw new Error('not used by the outbox tests');
  };
  const provider: BillingProvider = {
    id,
    capabilities,
    syncCustomer: async (c, input) => {
      script.calls.push(`sync:${c.idempotencyKey}`);
      return script.syncCustomer
        ? script.syncCustomer(c)
        : { remoteCustomerId: `cus_${input.orgId}` };
    },
    closeCustomer: async (c) => {
      script.calls.push(`close:${c.idempotencyKey}`);
      await script.closeCustomer?.(c);
    },
    submitStatement: unused,
    finalizeInvoice: unused,
    voidInvoice: unused,
    getInvoice: unused,
    findInvoiceByStatement: unused,
    listInvoicesSince: unused,
    createPortalLink: unused,
    createPaymentMethodLink: unused,
    verifyWebhook: async (_c, raw) => {
      if (raw.headers.get('x-test-signature') !== 'ok') throw new WebhookSignatureInvalid();
      const body = JSON.parse(new TextDecoder().decode(raw.body)) as { id: string };
      return { remoteEventId: body.id, payload: body };
    },
    normalize: (v): readonly BillingInboundEvent[] =>
      (v.payload as { events?: BillingInboundEvent[] }).events ?? [],
  };
  return { id, capabilities, create: () => provider };
}
