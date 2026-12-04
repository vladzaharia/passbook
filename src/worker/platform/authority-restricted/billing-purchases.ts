import {
  BILLING_ADDON_PURPOSE,
  BILLING_OVERLAY_ACCEPT_PURPOSE,
  CHANGE_PURPOSES,
} from './billing-accounts.ts';
import type { RestrictedEntries } from './types.ts';

export { BILLING_ADDON_PURPOSE };
/** A tenant buys an event pass (C8). */
export const BILLING_EVENT_PASS_PURPOSE = 'org.billing.event_pass';
/** A platform admin starts a pass on agreed terms (C8). */
export const BILLING_EVENT_PASS_START_PURPOSE = 'platform.billing.event_pass_start';

/** Purchases and event passes (0274) change what an org pays: only these purposes write them. */
export const billingPurchasesRestricted: RestrictedEntries = {
  restricted: {
    billing_purchases: [BILLING_ADDON_PURPOSE, BILLING_OVERLAY_ACCEPT_PURPOSE, ...CHANGE_PURPOSES],
    event_passes: [BILLING_EVENT_PASS_PURPOSE, BILLING_EVENT_PASS_START_PURPOSE],
    event_pass_bindings: [BILLING_EVENT_PASS_PURPOSE],
  },
};
