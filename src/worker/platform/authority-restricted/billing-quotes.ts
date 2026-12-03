import { BILLING_OVERLAY_ACCEPT_PURPOSE } from './billing-accounts.ts';
import type { RestrictedEntries } from './types.ts';

/** A platform admin saves a quote or changes a draft (C13b-2). */
export const BILLING_QUOTE_SAVE_PURPOSE = 'platform.billing.quote_save';
/** A platform admin sends or expires a quote (C13b-2). */
export const BILLING_QUOTE_STATUS_PURPOSE = 'platform.billing.quote_status';

/** Saved quotes are a platform sales record; the accept writes the quote beside its overlay, in one grant. */
export const billingQuotesRestricted: RestrictedEntries = {
  restricted: {
    billing_quotes: [
      BILLING_QUOTE_SAVE_PURPOSE,
      BILLING_QUOTE_STATUS_PURPOSE,
      BILLING_OVERLAY_ACCEPT_PURPOSE,
    ],
  },
};
