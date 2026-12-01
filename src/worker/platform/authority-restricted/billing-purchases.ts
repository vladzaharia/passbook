import type { RestrictedEntries } from './types.ts';

/** A tenant buys or removes an add-on (C8). */
export const BILLING_ADDON_PURPOSE = 'org.billing.purchase';
/** A tenant buys an event pass (C8). */
export const BILLING_EVENT_PASS_PURPOSE = 'org.billing.event_pass';
/** A platform admin starts a pass on agreed terms (C8). */
export const BILLING_EVENT_PASS_START_PURPOSE = 'platform.billing.event_pass_start';

/** Purchases and event passes (0274) change what an org pays: only these purposes write them. */
export const billingPurchasesRestricted: RestrictedEntries = {
  restricted: {
    billing_purchases: [BILLING_ADDON_PURPOSE],
    event_passes: [BILLING_EVENT_PASS_PURPOSE, BILLING_EVENT_PASS_START_PURPOSE],
    event_pass_bindings: [BILLING_EVENT_PASS_PURPOSE],
  },
};
