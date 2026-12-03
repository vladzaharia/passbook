import {
  BILLING_ADDON_PURPOSE,
  BILLING_CLOSE_PLATFORM_PURPOSE,
  BILLING_CLOSE_PURPOSE,
  BILLING_PLAN_SET_PURPOSE,
} from './billing-accounts.ts';
import {
  BILLING_EVENT_PASS_PURPOSE,
  BILLING_EVENT_PASS_START_PURPOSE,
} from './billing-purchases.ts';
import type { RestrictedEntries } from './types.ts';

/** The close step: seeds and closes an org's periods and writes the statement and its lines, also for a suspended org (S1). */
export const BILLING_PERIOD_JOB_PURPOSE = 'org.job.billing_period';
/** Deletes an org's money records once the 7 years after its purge have passed (wallet-38). Acts on a closed org. */
export const BILLING_MONEY_RETENTION_PURPOSE = 'org.job.billing_money_retention';

/** A close, a purchase or a plan start writes its one-off or final statement in its own batch. */
const BATCH_WRITERS = [
  BILLING_CLOSE_PURPOSE,
  BILLING_CLOSE_PLATFORM_PURPOSE,
  BILLING_ADDON_PURPOSE,
  BILLING_PLAN_SET_PURPOSE,
  BILLING_EVENT_PASS_PURPOSE,
  BILLING_EVENT_PASS_START_PURPOSE,
] as const;

/**
 * Periods, statements and lines (0471) are money records: only these purposes write them. A close or purchase
 * only inserts a statement and its lines (a close also moves the open period); the step and the retention
 * job are the only ones that change or delete one.
 */
export const billingStatementsRestricted: RestrictedEntries = {
  restricted: {
    billing_periods: [
      BILLING_PERIOD_JOB_PURPOSE,
      BILLING_CLOSE_PURPOSE,
      BILLING_CLOSE_PLATFORM_PURPOSE,
    ],
    billing_statements: [
      BILLING_PERIOD_JOB_PURPOSE,
      BILLING_MONEY_RETENTION_PURPOSE,
      ...BATCH_WRITERS,
    ],
    billing_statement_lines: [
      BILLING_PERIOD_JOB_PURPOSE,
      BILLING_MONEY_RETENTION_PURPOSE,
      ...BATCH_WRITERS,
    ],
    // Auto-up writes its subscription change in the close batch (S1b).
    billing_subscriptions: [BILLING_PERIOD_JOB_PURPOSE],
    // A credit is deleted only by the retention job; its insert stays the money route's (billing-provider.ts).
    // The step reserves a rated statement's credit by lowering `remaining_minor` (the trigger allows nothing else).
    billing_credits: [BILLING_MONEY_RETENTION_PURPOSE, BILLING_PERIOD_JOB_PURPOSE],
  },
  insertOnly: {
    billing_statements: [...BATCH_WRITERS],
    billing_statement_lines: [...BATCH_WRITERS],
  },
};
