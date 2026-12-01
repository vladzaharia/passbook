import type { DestructiveKind } from './lib/destructive-sql.ts';

/**
 * Reviewed destructive statements. Each entry names one target (table, plus column where the statement has one) in one
 * migration, so a later destructive statement in the same file still fails. A new entry needs a second reviewer.
 */
export interface DestructiveAllowance {
  file: string;
  kind: DestructiveKind;
  table: string;
  column?: string;
  reason: string;
}

export const DESTRUCTIVE_ALLOWLIST: readonly DestructiveAllowance[] = [];
