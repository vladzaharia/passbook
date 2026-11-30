import type { DestructiveAllowance } from '../destructive-migrations-allowlist.ts';
import { findDestructive } from './destructive-sql.ts';

/** One line per destructive statement in an added migration that no allowlist entry names. */
export function destructiveFailures(
  added: readonly { name: string; sql: string }[],
  allowlist: readonly DestructiveAllowance[],
): string[] {
  const out: string[] = [];
  for (const { name, sql } of added) {
    for (const d of findDestructive(sql)) {
      if (allowlist.some((a) => a.file === name && a.kind === d.kind)) continue;
      const text = d.statement.length > 80 ? `${d.statement.slice(0, 80)}...` : d.statement;
      out.push(
        `migrations/${name}: ${d.kind}: ${text} (destructive on the shared database; name it in tools/destructive-migrations-allowlist.ts with a reason)`,
      );
    }
  }
  return out;
}
