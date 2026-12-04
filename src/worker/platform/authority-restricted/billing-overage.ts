import type { RestrictedEntries } from './types.ts';

/** The hourly recompute: stores an org's figures, backs off one it could not rate, and claims each alert once (B10). */
export const BILLING_OVERAGE_JOB_PURPOSE = 'org.job.billing.overage';
/** An org's billing manager sets the custom cap and the alert preference (B10). */
export const BILLING_OVERAGE_CAP_PURPOSE = 'org.billing.overage_cap';

/** The cap row follows the recompute and the manager's setting; an alert claim is the recompute's alone. */
export const billingOverageRestricted: RestrictedEntries = {
  restricted: {
    billing_overage: [BILLING_OVERAGE_JOB_PURPOSE, BILLING_OVERAGE_CAP_PURPOSE],
    billing_overage_alerts: [BILLING_OVERAGE_JOB_PURPOSE],
  },
};
