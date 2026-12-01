import type { Fragment } from './changelog.ts';

/**
 * Fragments already on the base ref are append-only: a merge resolution must not delete one or drop
 * one of its entries (matched by `key`). Rewording a note, or adding entries or files, is fine.
 */
export function droppedFragmentFailures(
  base: ReadonlyMap<string, Fragment>,
  head: ReadonlyMap<string, Fragment>,
): string[] {
  const failures: string[] = [];
  for (const [file, fragment] of base) {
    const now = head.get(file);
    if (!now) {
      failures.push(
        `docs/api/changelog/${file} exists on the base ref but is gone; merge main, or restore it`,
      );
      continue;
    }
    const kept = new Set(now.changes.map((c) => c.key));
    for (const c of fragment.changes)
      if (!kept.has(c.key))
        failures.push(
          `docs/api/changelog/${file} lost the entry "${c.key}" the base ref has; restore it`,
        );
  }
  return failures;
}
