import { CREATOR_ORG_PURPOSE, PERSONAL_ORG_PURPOSE } from '../authority-personal.ts';
import type { RestrictedEntries } from './types.ts';

/** A platform admin sets an org's plan (C5). */
export const BILLING_PLAN_SET_PURPOSE = 'platform.billing.plan_set';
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
    billing_accounts: [...CREATE_PURPOSES, BILLING_PLAN_SET_PURPOSE],
    billing_subscriptions: [...CREATE_PURPOSES, BILLING_PLAN_SET_PURPOSE],
    billing_purchases: [BILLING_PURCHASE_PURPOSE],
  },
  // Creating an org opens the account and first subscription; it never changes them.
  insertOnly: {
    billing_accounts: [...CREATE_PURPOSES],
    billing_subscriptions: [...CREATE_PURPOSES],
  },
};
