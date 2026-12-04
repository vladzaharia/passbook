import { CREATOR_ORG_PURPOSE, PERSONAL_ORG_PURPOSE } from '../authority-personal.ts';
import type { RestrictedEntries } from './types.ts';

/** A platform admin sets an org's plan (C5). */
export const BILLING_PLAN_SET_PURPOSE = 'platform.billing.plan_set';
/** A platform admin accepts an Enterprise overlay: it replaces the subscription and stores the terms (C13a). */
export const BILLING_OVERLAY_ACCEPT_PURPOSE = 'platform.billing.overlay_accept';
/** An org's billing manager changes the plan, undoes an upgrade or drops a scheduled change (C7). */
export const BILLING_PLAN_CHANGE_PURPOSE = 'org.billing.plan_change';
/** Close ends the subscription and its add-ons: by the org's billing manager or owner, or a platform admin closing the org (C7). */
export const BILLING_CLOSE_PURPOSE = 'org.billing.close';
export const BILLING_CLOSE_PLATFORM_PURPOSE = 'platform.billing.close';

/** A tenant buys or removes an add-on (C8). Removing one bumps the account revision. */
export const BILLING_ADDON_PURPOSE = 'org.billing.purchase';

export const CHANGE_PURPOSES = [
  BILLING_PLAN_CHANGE_PURPOSE,
  BILLING_CLOSE_PURPOSE,
  BILLING_CLOSE_PLATFORM_PURPOSE,
] as const;

const CREATE_PURPOSES = [
  'platform.org.create',
  PERSONAL_ORG_PURPOSE,
  CREATOR_ORG_PURPOSE,
  'platform.job.template_sync',
  'platform.job.developer_sandbox.create',
] as const;

/** Accounts and subscriptions (0268) are platform-written: an org never edits its own plan or bill. */
export const billingAccountsRestricted: RestrictedEntries = {
  restricted: {
    billing_accounts: [
      ...CREATE_PURPOSES,
      BILLING_PLAN_SET_PURPOSE,
      BILLING_OVERLAY_ACCEPT_PURPOSE,
      ...CHANGE_PURPOSES,
      BILLING_ADDON_PURPOSE,
    ],
    billing_subscriptions: [
      ...CREATE_PURPOSES,
      BILLING_PLAN_SET_PURPOSE,
      BILLING_OVERLAY_ACCEPT_PURPOSE,
      ...CHANGE_PURPOSES,
    ],
  },
  // Creating an org opens the account and first subscription; it never changes them.
  insertOnly: {
    billing_accounts: [...CREATE_PURPOSES],
    billing_subscriptions: [...CREATE_PURPOSES],
  },
};
