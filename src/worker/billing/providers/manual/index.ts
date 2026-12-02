import type { BillingInboundEvent } from '../../../../shared/contracts/billing-provider.ts';
import { ProviderRejected, WebhookSignatureInvalid } from '../../errors.ts';
import type {
  BillingProvider,
  BillingProviderDefinition,
  ProviderCapabilities,
  RemoteInvoice,
  StatementSubmission,
} from '../../provider.ts';

const capabilities: ProviderCapabilities = {
  hostedPortal: false,
  autoCollect: false,
  checkout: false,
  webhooks: false,
  remoteState: false,
  currencies: ['usd'],
};

/** Invoices by hand: no network, no secrets, no state. An admin's mark-invoiced and mark-paid arrive as inbound events. */
function invoice(
  statementId: string,
  status: RemoteInvoice['status'],
  totalMinor = 0,
): RemoteInvoice {
  return {
    remoteInvoiceId: `man_inv_${statementId}`,
    statementId,
    status,
    number: null,
    totalMinor,
    paidMinor: 0,
    dueAt: null,
    hostedUrl: null,
  };
}

function noLink(): never {
  throw new ProviderRejected('NO_PORTAL');
}

function assertTotal(input: StatementSubmission): void {
  const sum = input.lines.reduce((total, line) => total + line.amountMinor, 0);
  if (sum !== input.totalMinor || input.totalMinor < 0) throw new ProviderRejected('INVALID');
}

const provider: BillingProvider = {
  id: 'manual',
  capabilities,
  syncCustomer: async (_c, input) => ({ remoteCustomerId: `man_cus_${input.orgId}` }),
  closeCustomer: async () => {},
  submitStatement: async (_c, input) => {
    assertTotal(input);
    return invoice(input.statementId, 'draft', input.totalMinor);
  },
  finalizeInvoice: async (_c, input) => invoice(input.statementId, 'awaiting_admin'),
  voidInvoice: async (_c, input) => invoice(input.statementId, 'void'),
  getInvoice: async () => null,
  findInvoiceByStatement: async () => null,
  listInvoicesSince: async () => ({ invoices: [], cursor: null }),
  createPortalLink: async () => noLink(),
  createPaymentMethodLink: async () => noLink(),
  verifyWebhook: async () => {
    throw new WebhookSignatureInvalid();
  },
  normalize: (): readonly BillingInboundEvent[] => [],
};

const definition: BillingProviderDefinition = {
  id: 'manual',
  capabilities,
  create: () => provider,
};

export default definition;
