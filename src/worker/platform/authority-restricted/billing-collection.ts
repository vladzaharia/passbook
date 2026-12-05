import { BILLING_INBOUND_APPLY_PURPOSE } from './billing-provider.ts';
import {
  BILLING_MONEY_RETENTION_PURPOSE,
  BILLING_PERIOD_JOB_PURPOSE,
} from './billing-statements.ts';
import type { RestrictedEntries } from './types.ts';

/** An admin approves a statement or re-rates it on today's rows (S2b). */
export const BILLING_STATEMENT_REVIEW_PURPOSE = 'platform.billing.statement_review';
/** An admin issues, voids or reissues a statement (S2b). */
export const BILLING_STATEMENT_ISSUE_PURPOSE = 'platform.billing.statement_issue';
/** An admin records a collection fact on an issued statement: invoiced, paid, failed, written off, refunded (S2b). */
export const BILLING_STATEMENT_COLLECT_PURPOSE = 'platform.billing.statement_collect';
/** An admin revokes what is left of a credit (S2b). */
export const BILLING_CREDIT_REVOKE_PURPOSE = 'platform.billing.credit_revoke';

const ACTORS = [
  BILLING_STATEMENT_REVIEW_PURPOSE,
  BILLING_STATEMENT_ISSUE_PURPOSE,
  BILLING_STATEMENT_COLLECT_PURPOSE,
] as const;

/**
 * What S2b adds to the money tables: its own purposes, and the existing ones it extends (the close step reserves
 * credits and writes the re-rate's action row; the inbound apply job records collection facts; retention deletes
 * the new tables). The tables are merged per table with the other billing areas.
 */
export const billingCollectionRestricted: RestrictedEntries = {
  restricted: {
    billing_statements: [
      BILLING_STATEMENT_REVIEW_PURPOSE,
      BILLING_STATEMENT_ISSUE_PURPOSE,
      BILLING_STATEMENT_COLLECT_PURPOSE,
      BILLING_INBOUND_APPLY_PURPOSE,
    ],
    billing_statement_lines: [BILLING_STATEMENT_REVIEW_PURPOSE, BILLING_STATEMENT_ISSUE_PURPOSE],
    billing_credits: [
      BILLING_STATEMENT_REVIEW_PURPOSE,
      BILLING_STATEMENT_ISSUE_PURPOSE,
      BILLING_CREDIT_REVOKE_PURPOSE,
    ],
    billing_credit_applications: [
      BILLING_PERIOD_JOB_PURPOSE,
      BILLING_STATEMENT_REVIEW_PURPOSE,
      BILLING_STATEMENT_ISSUE_PURPOSE,
      BILLING_MONEY_RETENTION_PURPOSE,
    ],
    billing_statement_actions: [
      BILLING_PERIOD_JOB_PURPOSE,
      ...ACTORS,
      BILLING_INBOUND_APPLY_PURPOSE,
      BILLING_MONEY_RETENTION_PURPOSE,
    ],
    billing_invoices: [
      BILLING_STATEMENT_COLLECT_PURPOSE,
      BILLING_INBOUND_APPLY_PURPOSE,
      BILLING_MONEY_RETENTION_PURPOSE,
    ],
    billing_payments: [
      BILLING_STATEMENT_COLLECT_PURPOSE,
      BILLING_INBOUND_APPLY_PURPOSE,
      BILLING_MONEY_RETENTION_PURPOSE,
    ],
    billing_outbox: [BILLING_STATEMENT_ISSUE_PURPOSE],
    billing_inbound_events: [BILLING_STATEMENT_COLLECT_PURPOSE],
    billing_provider_refs: [BILLING_STATEMENT_COLLECT_PURPOSE],
  },
  insertOnly: {
    billing_statement_actions: [
      BILLING_PERIOD_JOB_PURPOSE,
      ...ACTORS,
      BILLING_INBOUND_APPLY_PURPOSE,
    ],
    billing_invoices: [BILLING_STATEMENT_COLLECT_PURPOSE, BILLING_INBOUND_APPLY_PURPOSE],
    billing_payments: [BILLING_STATEMENT_COLLECT_PURPOSE, BILLING_INBOUND_APPLY_PURPOSE],
    billing_outbox: [BILLING_STATEMENT_ISSUE_PURPOSE],
    billing_inbound_events: [BILLING_STATEMENT_COLLECT_PURPOSE],
  },
};
