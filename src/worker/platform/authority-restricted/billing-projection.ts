import type { RestrictedEntries } from './types.ts';

/** The minute projection of subscriptions and purchases onto an org's entitlements (C6; F6 moves it with the rest). */
export const BILLING_PROJECTION_PURPOSE = 'org.job.billing.projection';

/** Grants are the projection's alone; the preset it follows from the plan is written by it and by the entitlement saves. */
export const billingProjectionRestricted: RestrictedEntries = {
  restricted: {
    org_entitlement_grants: [BILLING_PROJECTION_PURPOSE],
    entitlement_value_ranks: ['platform.entitlement_ranks.update'],
    org_entitlements: [BILLING_PROJECTION_PURPOSE],
  },
};
