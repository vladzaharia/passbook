import { posix } from 'node:path';

export interface MigrationOrderInput {
  /** Migration paths on the base ref, such as `migrations/0001_a.sql`; null when the ref is unavailable. */
  base: readonly string[] | null;
  /** Migration paths on the branch, same shape. */
  current: readonly string[];
  /** Paths allowed to land low, each with a reason. */
  allowlist: Readonly<Record<string, { reason: string }>>;
}

const numberOf = (file: string): number | null => {
  const match = /^(\d{4})_/.exec(posix.basename(file));
  return match?.[1] === undefined ? null : Number(match[1]);
};

/**
 * One line per file added since the base whose number is below the base's highest in the same folder. Files already on
 * the base are ignored. Without a base there is nothing to compare, so nothing fails (the caller skips or fails the ref).
 */
export function migrationOrderFailures({
  base,
  current,
  allowlist,
}: MigrationOrderInput): string[] {
  if (base === null) return [];
  const onBase = new Set(base);
  const maxByDir = new Map<string, number>();
  for (const file of base) {
    const n = numberOf(file);
    const dir = posix.dirname(file);
    if (n !== null && n > (maxByDir.get(dir) ?? -1)) maxByDir.set(dir, n);
  }
  const out: string[] = [];
  for (const file of current) {
    if (onBase.has(file) || allowlist[file] !== undefined) continue;
    const n = numberOf(file);
    const max = maxByDir.get(posix.dirname(file));
    if (n === null || max === undefined || n >= max) continue;
    const pad = String(max).padStart(4, '0');
    out.push(
      `${file}: numbered below the base's max ${pad}; renumber above ${pad} or add it to tools/migration-order-allowlist.ts with a reason`,
    );
  }
  return out.sort();
}
