import type { TableScope } from './authority-tables.ts';

/** Collection (0525): credit applications, invoices, payments and the action log are money records a purge keeps. */
export const BILLING_COLLECTION_TABLES: Readonly<Record<string, TableScope>> = {
  billing_credit_applications: {
    org: 'org_id',
    conflict: ['credit_id', 'statement_id', 'statement_revision'],
  },
  billing_invoices: { org: 'org_id', conflict: ['statement_id'] },
  billing_payments: { org: 'org_id' },
  billing_statement_actions: { org: 'org_id', conflict: ['statement_id', 'fact_key'] },
};
