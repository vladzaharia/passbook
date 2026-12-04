import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  type EntitlementValue,
  entitlementDef,
} from '@/shared/contracts/entitlements.ts';
import { featureLabel, readOption, recipeText, sameRead } from '@/shared/entitlement-options.ts';
import { type OptionRow, optionRows } from '@/shared/entitlement-options-display.ts';
import { formatValue, isOff } from '@/web/admin/orgs/features/values.ts';

/** `preset` is the plan's own value; the rest are things that changed it. Reserved kinds wait for their packages. */
export type InclusionSource =
  | 'preset'
  | 'override'
  | 'addon'
  | 'pack'
  | 'doorday'
  | 'overlay'
  | 'notice';

/** One feature as the inclusions list shows it. */
export interface InclusionItem {
  key: EntitlementKey;
  value: EntitlementValue;
  source: InclusionSource;
  /** An override past its end no longer changes the value, so it does not count as changed. */
  expired?: boolean;
  /** One option of a feature that is shown a line per option; `value` is still the whole feature's. */
  option?: OptionRow;
  /** What the plan alone gives, when known; an option line is "changed" only if it reads differently there. */
  planValue?: EntitlementValue;
  /** Set by expandOptions: whether this line is one the source changed. Unset reads as the feature's own source. */
  lineChanged?: boolean;
}

/** Words for a source pill; never the raw kind. */
export const SOURCE_LABEL: Record<InclusionSource, string> = {
  preset: 'Plan',
  override: 'Override',
  addon: 'Add-on',
  pack: 'Pack',
  doorday: 'Door day',
  overlay: 'Overlay',
  notice: 'Notice',
};

/** A label for a source this build does not know; a new kind never reads as its raw string. */
export const sourceLabel = (source: string): string =>
  (SOURCE_LABEL as Record<string, string | undefined>)[source] ?? 'Changed';

/** Changed from the plan and still in force. */
export const isChanged = (item: Pick<InclusionItem, 'source' | 'expired'>): boolean =>
  item.source !== 'preset' && !item.expired;

const KNOWN = new Set<string>(ENTITLEMENT_KEYS);
export const isKnownKey = (key: string): key is EntitlementKey => KNOWN.has(key);

export const labelOf = (key: string): string =>
  isKnownKey(key) ? (featureLabel(key) ?? key) : key;

/** A span of days in a whole unit: years for multiples of 365, months for multiples of 30, else days. */
export const span = (days: number): string => {
  if (days >= 365 && days % 365 === 0) return `${days / 365} year${days === 365 ? '' : 's'}`;
  if (days === 183) return '6 months';
  if (days >= 30 && days % 30 === 0) {
    const months = days / 30;
    return `${months} month${months === 1 ? '' : 's'}`;
  }
  return `${days} day${days === 1 ? '' : 's'}`;
};

/** The value as text; day-count limits read as spans. An unknown key shows its raw value rather than throwing. */
export const valueText = (key: string, value: EntitlementValue | undefined): string => {
  if (!isKnownKey(key)) return String(value ?? 'Off');
  if (
    key.endsWith('Days') &&
    entitlementDef(key).kind === 'limit' &&
    typeof value === 'number' &&
    value > 0
  )
    return span(value);
  return formatValue(key, value);
};

/** A row's own id: the feature's key, or the option's id. */
export const itemId = (item: Pick<InclusionItem, 'key' | 'option'>): string =>
  item.option?.line.id ?? item.key;

export const itemLabel = (item: Pick<InclusionItem, 'key' | 'option'>): string =>
  item.option?.line.label ?? labelOf(item.key);

/** An option row reads like a flag: On, Off, or the recipes it is limited to. */
export const itemValueText = (item: Pick<InclusionItem, 'key' | 'value' | 'option'>): string => {
  const read = item.option?.read;
  if (!read) return valueText(item.key, item.value);
  return read.state === 'limited' ? recipeText(read) : read.state === 'on' ? 'On' : 'Off';
};

/**
 * One row per option for the features that split; every other item stays as it is. Only the lines that read
 * differently from the plan are marked changed; when the source changes none of them, the first line is.
 */
export const expandOptions = (items: readonly InclusionItem[]): InclusionItem[] =>
  items.flatMap((item) => {
    const rows = optionRows(item.key, item.value);
    if (!rows) return [item];
    const differs = rows.map(
      (r) => item.planValue === undefined || !sameRead(readOption(r.line, item.planValue), r.read),
    );
    const some = differs.includes(true);
    return rows.map((option, i) => ({ ...item, option, lineChanged: some ? differs[i] : i === 0 }));
  });

/** Changed from the plan and still in force; for an option line, only when this line is the one that moved. */
export const isLineChanged = (item: InclusionItem): boolean =>
  isChanged(item) && item.lineChanged !== false;

export const isOffValue = (key: string, value: EntitlementValue | undefined): boolean =>
  isKnownKey(key) ? isOff(key, value) : value === undefined || value === 0;

export const itemIsOff = (item: Pick<InclusionItem, 'key' | 'value' | 'option'>): boolean =>
  item.option ? item.option.read.state === 'off' : isOffValue(item.key, item.value);

/** On, and not a block list: a block list names what the plan lacks, so it is never an inclusion. */
export const isIncluded = (item: Pick<InclusionItem, 'key' | 'value' | 'option'>): boolean => {
  if (item.option) return item.option.read.state !== 'off';
  if (!isKnownKey(item.key)) return !isOffValue(item.key, item.value);
  const def = entitlementDef(item.key);
  return !(def.kind === 'list' && def.block) && !isOffValue(item.key, item.value);
};

interface HasItems {
  items: readonly {
    key: EntitlementKey;
    value: EntitlementValue;
    source: InclusionSource;
    presetValue?: EntitlementValue;
  }[];
}

/** The org's own entitlements (`/orgs/{id}/entitlements`). */
export const fromOwn = (dto: HasItems): InclusionItem[] =>
  dto.items.map(({ key, value, source, presetValue }) => ({
    key,
    value,
    source,
    ...(presetValue !== undefined ? { planValue: presetValue } : {}),
  }));

/** The platform view (`/platform/orgs/{id}/entitlements`). */
export const fromPlatform = (dto: HasItems): InclusionItem[] => fromOwn(dto);
