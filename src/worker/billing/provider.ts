import type { BillingInboundEvent } from '../../shared/contracts/billing-provider.ts';
import type { Logger } from '../platform/log.ts';
import type { SafeFetch } from '../platform/safe-fetch.ts';
import type { VerifiedInbound } from './inbound-token.ts';

export type Currency = 'usd';
export const PROVIDER_ID = /^[a-z][a-z0-9-]{1,31}$/;

export interface ProviderCapabilities {
  readonly hostedPortal: boolean;
  readonly autoCollect: boolean;
  readonly checkout: boolean;
  readonly webhooks: boolean;
  /** get/find/list are authoritative. False: PassBook's own mirror is, and the core never calls them. */
  readonly remoteState: boolean;
  readonly currencies: readonly Currency[];
}

/** What a provider may use: no DB, no env, no clock of its own. */
export interface ProviderEnv {
  readonly fetch: SafeFetch;
  /** Only `BILLING_<ID>_*` names resolve. */
  secret(name: string): string | undefined;
  readonly log: Logger;
}

export interface ProviderCall {
  readonly now: number;
  readonly idempotencyKey: string;
}

export interface CustomerSync {
  orgId: string;
  revision: number;
  currency: Currency;
  name: string;
  email: string | null;
  country: string | null;
  taxId: string | null;
  remoteCustomerId: string | null;
}

export interface StatementLine {
  seq: number;
  kind: string;
  description: string;
  quantity: number;
  /** Negative for kind 'credit'. */
  amountMinor: number;
}

export interface StatementSubmission {
  statementId: string;
  orgId: string;
  revision: number;
  remoteCustomerId: string;
  currency: Currency;
  periodStart: number;
  periodEnd: number;
  lines: readonly StatementLine[];
  totalMinor: number;
}

export type RemoteInvoiceStatus =
  | 'draft'
  | 'awaiting_admin'
  | 'open'
  | 'paid'
  | 'uncollectible'
  | 'void';

export interface RemoteInvoice {
  remoteInvoiceId: string;
  statementId: string | null;
  status: RemoteInvoiceStatus;
  number: string | null;
  totalMinor: number;
  paidMinor: number;
  dueAt: number | null;
  hostedUrl: string | null;
}

export interface RawInbound {
  headers: Headers;
  body: Uint8Array;
  receivedAt: number;
}
export interface VerifiedPayload {
  remoteEventId: string;
  payload: unknown;
}

export interface BillingLink {
  url: string;
  expiresAt: number;
}

export interface BillingProvider {
  readonly id: string;
  readonly capabilities: ProviderCapabilities;
  syncCustomer(c: ProviderCall, input: CustomerSync): Promise<{ remoteCustomerId: string }>;
  closeCustomer(c: ProviderCall, input: { orgId: string; remoteCustomerId: string }): Promise<void>;
  submitStatement(c: ProviderCall, input: StatementSubmission): Promise<RemoteInvoice>;
  finalizeInvoice(
    c: ProviderCall,
    input: { remoteInvoiceId: string; statementId: string },
  ): Promise<RemoteInvoice>;
  voidInvoice(
    c: ProviderCall,
    input: { remoteInvoiceId: string; statementId: string },
  ): Promise<RemoteInvoice>;
  getInvoice(c: ProviderCall, remoteInvoiceId: string): Promise<RemoteInvoice | null>;
  findInvoiceByStatement(
    c: ProviderCall,
    input: { statementId: string; remoteCustomerId: string },
  ): Promise<RemoteInvoice | null>;
  listInvoicesSince(
    c: ProviderCall,
    input: { since: number; cursor: string | null },
  ): Promise<{ invoices: RemoteInvoice[]; cursor: string | null }>;
  createPortalLink(
    c: ProviderCall,
    input: { remoteCustomerId: string; returnUrl: string },
  ): Promise<BillingLink>;
  createPaymentMethodLink(
    c: ProviderCall,
    input: { remoteCustomerId: string; returnUrl: string },
  ): Promise<BillingLink>;
  /** Throws WebhookSignatureInvalid. Checks a 5 minute timestamp tolerance where the scheme has one. */
  verifyWebhook(c: ProviderCall, raw: RawInbound): Promise<VerifiedPayload>;
  /** Pure: same input, same output. An unknown type gives []. Output passes BillingInboundEventSchema.strict(). */
  normalize(v: VerifiedInbound): readonly BillingInboundEvent[];
}

export interface BillingProviderDefinition {
  /** Equals the folder name. */
  readonly id: string;
  readonly capabilities: ProviderCapabilities;
  create(env: ProviderEnv): BillingProvider;
}
