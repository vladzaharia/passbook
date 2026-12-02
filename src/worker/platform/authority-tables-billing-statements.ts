import type { TableScope } from './authority-tables.ts';

/** Statements (0451): periods are bookkeeping, statements and their lines are money records a purge keeps. */
export const BILLING_STATEMENT_TABLES: Readonly<Record<string, TableScope>> = {
  billing_periods: { org: 'org_id', conflict: ['org_id', 'start_ms'] },
  billing_statements: { org: 'org_id', conflict: ['org_id', 'kind', 'period_key', 'reissue'] },
  billing_statement_lines: {
    org: 'org_id',
    conflict: ['statement_id', 'statement_revision', 'position'],
  },
};
