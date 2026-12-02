import { BILLING_OVERLAY_ACCEPT_PURPOSE } from './billing-accounts.ts';
import type { RestrictedEntries } from './types.ts';

/** Enterprise overlays (0383) are the negotiated price of one org: only an accept writes one. */
export const billingOverlaysRestricted: RestrictedEntries = {
  restricted: { catalog_overlays: [BILLING_OVERLAY_ACCEPT_PURPOSE] },
};
