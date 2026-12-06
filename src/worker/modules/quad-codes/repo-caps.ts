import { type GrantPart, writePart } from '../../platform/authority-include.ts';
import { bumpIfSql } from '../../platform/counters.ts';
import { first } from '../../platform/db.ts';

export interface MissBudget {
  key: string;
  at: number;
  cap: number;
}

/** Bumps one miss counter unless it is at its cap. */
export async function bumpMissCounter(db: D1Database, { key, at, cap }: MissBudget): Promise<void> {
  const { sql, params } = bumpIfSql(key, at, {
    sql: 'COALESCE((SELECT count FROM counters WHERE key = ? AND window_start = ?), 0) < ?',
    params: [key, at, cap],
  });
  await first<{ count: number }>(db, sql, params);
}

/** Miss counters as parts of a stop grant, each applying only after the statement before it changed a row. */
export function missGrantParts(budgets: readonly MissBudget[]): GrantPart[] {
  return budgets.map(({ key, at, cap }) =>
    writePart(
      `INSERT INTO counters (key, window_start, count) SELECT ?, ?, 1 WHERE changes()=1 AND {grant}
    ON CONFLICT (key, window_start) DO UPDATE SET count=MIN(count+1, ?) RETURNING count`,
      [key, at, cap],
    ),
  );
}
