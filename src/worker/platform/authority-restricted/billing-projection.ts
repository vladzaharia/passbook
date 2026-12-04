import { CATALOG_NOTICE_PURPOSE, CATALOG_PUBLISH_JOB_PURPOSE } from './billing-catalog.ts';
import { ENTITLEMENT_EXPIRY_PURPOSE } from './entitlements.ts';
import type { RestrictedEntries } from './types.ts';

/** The minute projection of subscriptions and purchases onto an org's entitlements (C6; F6 moves it with the rest). */
export const BILLING_PROJECTION_PURPOSE = 'org.job.billing.projection';

/** Grants are the projection's alone; the preset it follows from the plan is written by it and by the entitlement saves. */
export const billingProjectionRestricted: RestrictedEntries = {
  restricted: {
    org_entitlement_grants: [
      BILLING_PROJECTION_PURPOSE,
      // The writers that journal an entitlement change re-evaluate the pack grants' `held` in the same batch.
      'platform.org.entitlements_set',
      ENTITLEMENT_EXPIRY_PURPOSE,
      // A reduction's notice rows (C4b), and the move that journals the org's preset change.
      CATALOG_NOTICE_PURPOSE,
      CATALOG_PUBLISH_JOB_PURPOSE,
    ],
    entitlement_value_ranks: [],
    org_entitlements: [BILLING_PROJECTION_PURPOSE],
  },
};
