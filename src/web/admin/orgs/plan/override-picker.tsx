import type { EntitlementKey } from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import type { InclusionItem } from '@/web/billing/inclusions/item.ts';
import { rowIconFor } from '@/web/billing/inclusions/row-icons.ts';
import { Combobox, type ComboboxOption } from '@/web/ui/index.ts';
import { RowIcon } from '@/web/ui/row-icon.tsx';
import { FEATURE_GROUPS, formatValue } from '../features/values.ts';

const SEP = '|';

/**
 * One search over every feature, by label, area or key. Each option reads its current value and
 * whether an override stands. The option value carries the area so the list's own filter matches it.
 */
export function OverridePicker({
  items,
  onPick,
  disabled,
}: {
  items: readonly InclusionItem[];
  onPick: (key: EntitlementKey) => void;
  disabled?: boolean;
}) {
  const byKey = new Map(items.map((i) => [i.key, i]));
  const options: ComboboxOption[] = FEATURE_GROUPS.flatMap((group) =>
    group.keys.map((key) => {
      const item = byKey.get(key);
      const icon = rowIconFor(key, group.title);
      return {
        value: `${key}${SEP}${group.title}`,
        label: `${ENTITLEMENT_LABEL[key]} · ${formatValue(key, item?.value)}${
          item?.source === 'override' ? ' · Overridden' : ''
        }`,
        icon: icon ? <RowIcon icon={icon} /> : undefined,
      };
    }),
  );
  return (
    <Combobox
      placeholder="Add override"
      searchPlaceholder="Search features"
      emptyText="No feature"
      options={options}
      disabled={disabled}
      onValueChange={(v) => onPick(v.split(SEP)[0] as EntitlementKey)}
    />
  );
}
