import type { RestrictedEntries } from './types.ts';

/** A platform admin combines a finding on one bill or dismisses it (C12). */
export const BILLING_LINKAGE_DECIDE_PURPOSE = 'platform.billing.linkage_decide';
/** The daily detector refreshes open findings and drops the ones that no longer hold (C12). */
export const BILLING_LINKAGE_JOB_PURPOSE = 'platform.job.billing_linkage';

/** Findings are platform-only: no org writes or reads one through a grant, and the job never touches a decided row. */
export const billingLinkageRestricted: RestrictedEntries = {
  restricted: {
    billing_linkage_findings: [BILLING_LINKAGE_DECIDE_PURPOSE, BILLING_LINKAGE_JOB_PURPOSE],
  },
};
