import { CREATOR_ORG_PURPOSE, PERSONAL_ORG_PURPOSE } from '../authority-personal.ts';
import type { RestrictedEntries } from './types.ts';

/** A platform admin sets an org's plan (C5). */
export const BILLING_PLAN_SET_PURPOSE = 'platform.billing.plan_set';
/** An org's billing manager changes the plan, undoes an upgrade or drops a scheduled change (C7). */
export const BILLING_PLAN_CHANGE_PURPOSE = 'org.billing.plan_change';
/** Close ends the subscription and its add-ons: by the org's owner, or a platform admin closing the org (C7). */
export const BILLING_CLOSE_PURPOSE = 'org.billing.close';
export const BILLING_CLOSE_PLATFORM_PURPOSE = 'platform.billing.close';

const CHANGE_PURPOSES = [
  BILLING_PLAN_CHANGE_PURPOSE,
  BILLING_CLOSE_PURPOSE,
  BILLING_CLOSE_PLATFORM_PURPOSE,
] as const;

/** Reserved for the purchase writer (a later package); until then nothing writes `billing_purchases`. */
export const BILLING_PURCHASE_PURPOSE = 'platform.billing.purchase';

const CREATE_PURPOSES = [
  'platform.org.create',
  PERSONAL_ORG_PURPOSE,
  CREATOR_ORG_PURPOSE,
  'platform.job.template_sync',
  'platform.job.developer_sandbox.create',
] as const;

/** Accounts, subscriptions and purchases (0268) are platform-written: an org never edits its own plan or bill. */
export const billingAccountsRestricted: RestrictedEntries = {
  restricted: {
    billing_accounts: [...CREATE_PURPOSES, BILLING_PLAN_SET_PURPOSE, ...CHANGE_PURPOSES],
    billing_subscriptions: [...CREATE_PURPOSES, BILLING_PLAN_SET_PURPOSE, ...CHANGE_PURPOSES],
    billing_purchases: [BILLING_PURCHASE_PURPOSE, ...CHANGE_PURPOSES],
  },
  // Creating an org opens the account and first subscription; it never changes them.
  insertOnly: {
    billing_accounts: [...CREATE_PURPOSES],
    billing_subscriptions: [...CREATE_PURPOSES],
  },
};
