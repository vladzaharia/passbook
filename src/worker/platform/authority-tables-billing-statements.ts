import type { TableScope } from './authority-tables.ts';
import { BILLING_COLLECTION_TABLES } from './authority-tables-billing-collection.ts';

/** Statements (0471): periods are bookkeeping, statements and their lines are money records a purge keeps. */
export const BILLING_STATEMENT_TABLES: Readonly<Record<string, TableScope>> = {
  billing_periods: { org: 'org_id', conflict: ['org_id', 'start_ms'] },
  billing_statements: { org: 'org_id', conflict: ['org_id', 'kind', 'period_key', 'reissue'] },
  billing_statement_lines: {
    org: 'org_id',
    conflict: ['statement_id', 'statement_revision', 'position'],
  },
  ...BILLING_COLLECTION_TABLES,
};
