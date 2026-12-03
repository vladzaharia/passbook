import type { ValueStatements } from './act-value-statements.ts';
import type { historyPlan } from './card.ts';
import type { CountsPlan } from './counts.ts';
import type { afterReads } from './scan-capture.ts';
import { SCAN_COMMIT_TABLES } from './scan-write-grant.ts';

export const VALUE_TABLES = [...SCAN_COMMIT_TABLES, 'passes'];
export const CODES = {
  retention: 'SCAN_DAILY_LIMIT',
  stale: 'PASS_CONFLICT',
  lineage: 'PASS_CONFLICT',
  release: 'TEMPLATE_RELEASE_CONFLICT',
} as const;

/** One batch's worth of what the answer needs: the statements, the counts and the display reads. */
export interface Planned {
  statements: ValueStatements;
  counts: CountsPlan;
  bound: ReturnType<Awaited<ReturnType<typeof historyPlan>>['bind']> | null;
  reads: ReturnType<typeof afterReads>;
}
