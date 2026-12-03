import type { EntitlementKey, EntitlementValue } from '@/shared/contracts/entitlements.ts';
import { optionLines, optionText, readOption, sameRead } from '@/shared/entitlement-options.ts';

/** The option lines of a bundled feature that read differently between two values; none for other features. */
export function optionChanges(
  key: EntitlementKey,
  from: EntitlementValue | undefined,
  to: EntitlementValue | undefined,
): { label: string; from: string; to: string }[] {
  return (optionLines(key) ?? []).flatMap((line) => {
    const a = readOption(line, from);
    const b = readOption(line, to);
    return sameRead(a, b) ? [] : [{ label: line.label, from: optionText(a), to: optionText(b) }];
  });
}
