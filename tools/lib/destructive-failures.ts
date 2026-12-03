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
      if (
        allowlist.some(
          (a) =>
            a.file === name &&
            a.kind === d.kind &&
            a.table === d.table &&
            (a.column ?? '') === (d.column ?? ''),
        )
      )
        continue;
      const text = d.statement.length > 80 ? `${d.statement.slice(0, 80)}...` : d.statement;
      out.push(
        `${name.startsWith('workers/') ? '' : 'migrations/'}${name}: ${d.kind} on ${d.table}${d.column ? `.${d.column}` : ''}: ${text} (destructive on the shared database; name it in tools/destructive-migrations-allowlist.ts with a reason; run git fetch if the base ref is stale)`,
      );
    }
  }
  return out;
}

/** In CI a missing base ref must fail, not skip: a shallow clone would otherwise turn the gate off. */
export function missingBaseVerdict(env: Record<string, string | undefined>): 'fail' | 'skip' {
  return env.CI ? 'fail' : 'skip';
}

/** An all-zero ref (first push of a branch) has no base; compare against the parent commit. */
export function normalizeRef(ref: string): string {
  return /^0+$/.test(ref) ? 'HEAD^' : ref;
}
