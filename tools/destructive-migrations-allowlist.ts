import type { DestructiveKind } from './lib/destructive-sql.ts';

/** Reviewed destructive migrations. A new migration with DROP TABLE, DROP COLUMN, a rename, an unfiltered DELETE or UPDATE, or a table rebuild must be named here. */
export interface DestructiveAllowance {
  file: string;
  kind: DestructiveKind;
  reason: string;
}

export const DESTRUCTIVE_ALLOWLIST: readonly DestructiveAllowance[] = [];
