import { describe, expect, it } from 'vitest';

const sources = import.meta.glob(['../../**/*.ts', '!../../**/*.test.ts', '!../../**/*fixtures*'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/**
 * `passes_holder_ends_badge` stamps a link's `ended_at` from `modified_at` (there is no clock in a
 * trigger), so a statement that moves `holder_email` or `owner_user_id` should write it too. These
 * paths do not yet; the link then ends at the older of the stamps, which stays valid. They belong to
 * other modules, so they are named here, not changed. A new offender fails the test.
 */
const KNOWN_GAPS = [
  '/passes/credential-link.ts',
  '/passes/repo-pass-grants.ts',
  '/passes/repo-pass-trusted.ts',
];

describe('statements that move a pass holder write modified_at', () => {
  it('finds no new path without it', () => {
    const missing: string[] = [];
    for (const [path, source] of Object.entries(sources)) {
      for (const m of source.matchAll(/update\(\s*'passes'|UPDATE passes\b/g)) {
        const rest = source.slice(m.index, m.index + 2500);
        const end = rest.search(/\bwhere\s*:|\bWHERE\b/);
        const segment = end >= 0 ? rest.slice(0, end) : rest;
        if (
          /\b(holder_email|owner_user_id)\b\s*[:=]/.test(segment) &&
          !segment.includes('modified_at')
        )
          missing.push(path);
      }
    }
    const unexpected = [...new Set(missing)].filter(
      (path) => !KNOWN_GAPS.some((gap) => path.endsWith(gap)),
    );
    expect(unexpected).toEqual([]);
  });
});
