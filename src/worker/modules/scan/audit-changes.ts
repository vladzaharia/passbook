export type RuleChanges = Record<string, [unknown, unknown]>;

/** `{field: [before, after]}` for the rule-bearing fields that really change; never free text, PINs, codes or PII. */
export function ruleChanges(fields: RuleChanges): RuleChanges {
  return Object.fromEntries(
    Object.entries(fields).filter(([, [a, b]]) => JSON.stringify(a) !== JSON.stringify(b)),
  );
}

/** `settings.<key>` before and after for the keys a request named. Scanner settings hold no secrets. */
export function settingsChanges(
  before: object,
  after: object | null,
  named: readonly string[],
): RuleChanges {
  if (!after) return {};
  const a = before as Record<string, unknown>;
  const b = after as Record<string, unknown>;
  return Object.fromEntries(named.map((k) => [`settings.${k}`, [a[k] ?? null, b[k] ?? null]]));
}

/** The templates a scanner accepts, order-independent. */
export const sortedIds = (ids: readonly string[]): string[] => [...ids].sort();
