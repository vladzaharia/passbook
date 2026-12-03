/** Runs git with these arguments and returns stdout; throws when git or the ref is unavailable. */
export type GitRunner = (args: string[]) => string;

const RECENT = 5;

const numberOf = (path: string): number | null => {
  const match = /(?:^|\/)(\d{4})_[^/]*\.sql$/.exec(path);
  return match?.[1] ? Number.parseInt(match[1], 10) : null;
};

const numbers = (output: string): number[] =>
  output
    .split('\n')
    .map(numberOf)
    .filter((n): n is number => n !== null);

/**
 * First migration number the prefix probe walks; earlier ones are applied unprobed. 0 walks every
 * migration: with CI_FULL=1, and whenever git or the base is unavailable.
 */
export function migrationPrefixFrom(
  env: Record<string, string | undefined>,
  git: GitRunner,
): number {
  if (env.CI_FULL === '1') return 0;
  const base = env.GITHUB_BASE_REF ? `origin/${env.GITHUB_BASE_REF}` : 'origin/main';
  try {
    const changed = numbers(git(['diff', '--name-only', base, '--', 'migrations']));
    if (changed.length > 0) return Math.min(...changed);
    const max = Math.max(...numbers(git(['ls-tree', '--name-only', base, 'migrations/'])));
    return Number.isFinite(max) ? Math.max(0, max - RECENT) : 0;
  } catch {
    return 0;
  }
}
