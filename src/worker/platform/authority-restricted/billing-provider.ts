import { BILLING_CLOSE_PLATFORM_PURPOSE, BILLING_CLOSE_PURPOSE } from './billing-accounts.ts';
import type { RestrictedEntries } from './types.ts';

/** A platform admin records a credit on an organization (S2a). */
export const BILLING_CREDIT_PURPOSE = 'platform.billing.credit';
/** The outbox job claims, sends and finishes rows, and keeps the provider refs (S2a). */
export const BILLING_OUTBOX_PURPOSE = 'platform.job.billing_outbox';
/** The webhook route stores a verified event and nothing else (S2a). */
export const BILLING_INBOUND_INGEST_PURPOSE = 'platform.job.billing_inbound_ingest';
/** The inbound job applies a stored event to the refs (S2a). */
export const BILLING_INBOUND_APPLY_PURPOSE = 'platform.job.billing_inbound_apply';

/** Money and money-adjacent tables: only these purposes write them, whatever the grant's `tables`. */
export const billingProviderRestricted: RestrictedEntries = {
  restricted: {
    billing_credits: [BILLING_CREDIT_PURPOSE],
    billing_provider_refs: [BILLING_OUTBOX_PURPOSE, BILLING_INBOUND_APPLY_PURPOSE],
    billing_outbox: [BILLING_CLOSE_PURPOSE, BILLING_CLOSE_PLATFORM_PURPOSE, BILLING_OUTBOX_PURPOSE],
    billing_inbound_events: [BILLING_INBOUND_INGEST_PURPOSE, BILLING_INBOUND_APPLY_PURPOSE],
  },
  insertOnly: {
    billing_credits: [BILLING_CREDIT_PURPOSE],
    billing_outbox: [BILLING_CLOSE_PURPOSE, BILLING_CLOSE_PLATFORM_PURPOSE],
    billing_inbound_events: [BILLING_INBOUND_INGEST_PURPOSE],
  },
};
