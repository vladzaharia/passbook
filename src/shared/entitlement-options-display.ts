import type { EntitlementValue } from '@/shared/contracts/entitlements.ts';
import { ALL_STYLES_TEXT, NO_OPTIONS_TEXT } from '@/shared/copy/entitlement-options.ts';
import {
  list,
  type OptionLine,
  type OptionRead,
  optionLines,
  optionText,
  readOption,
  recipeText,
  sameRead,
  sameValue,
  TYPES,
  typeOf,
} from './entitlement-options.ts';

/** A connector type in words, for a type this build has no name for. */
export const words = (id: string): string =>
  id.charAt(0).toUpperCase() + id.slice(1).replace(/[-_]+/g, ' ');

export interface OptionRow {
  line: OptionLine;
  read: OptionRead;
}

/**
 * The option rows a value shows, for a reader who only sees what is in force; undefined for a feature that
 * is not split. With All connectors on the per-type rows add nothing, so they drop; otherwise All connectors does.
 */
export function optionRows(
  key: string,
  value: EntitlementValue | undefined,
): OptionRow[] | undefined {
  const lines = optionLines(key);
  if (!lines) return undefined;
  const unknown =
    key === 'connectors'
      ? [
          ...new Set(
            list(value)
              .filter((e) => e !== '*')
              .map(typeOf),
          ),
        ]
          .filter((type) => !TYPES.includes(type))
          .map(
            (type): OptionLine => ({
              id: `connectors#${type}`,
              key: 'connectors',
              connector: type,
              label: words(type),
            }),
          )
      : [];
  const rows = [...lines, ...unknown].map((line) => ({ line, read: readOption(line, value) }));
  if (key !== 'connectors') return rows;
  const all = rows.some((r) => r.line.connector === '*' && r.read.state === 'on');
  return rows.filter((r) => (r.line.connector === '*') === all);
}

export interface OptionChange {
  line: OptionLine;
  from: string;
  to: string;
}

/** The options whose state differs between two values, in display order; empty when none does or the feature is not split. */
export function changedOptions(
  key: string,
  before: EntitlementValue | undefined,
  after: EntitlementValue | undefined,
): OptionChange[] {
  return (optionLines(key) ?? []).flatMap((line) => {
    const from = readOption(line, before);
    const to = readOption(line, after);
    return sameRead(from, to) ? [] : [{ line, from: optionText(from), to: optionText(to) }];
  });
}

/** Whether two values of a split feature mean the same; for the block list, no value and [] both block nothing. */
export function sameOptionValue(
  key: string,
  a: EntitlementValue | undefined,
  b: EntitlementValue | undefined,
): boolean {
  const norm = (v: EntitlementValue | undefined) =>
    key === 'templates.stylesBlocked' && v === undefined ? [] : v;
  return sameValue(norm(a), norm(b));
}

/** The entries of a value as written, for a change that moves no option line: "None" when empty. */
export const rawEntries = (value: EntitlementValue | undefined): string =>
  list(value).length ? list(value).join(', ') : NO_OPTIONS_TEXT;

/**
 * How a split feature's change reads when no option line moved (a type this build lacks, `shopify` to
 * `shopify/*`): the raw entries both sides. Undefined when the values mean the same, such as a reorder.
 */
export function rawChange(
  key: string,
  before: EntitlementValue | undefined,
  after: EntitlementValue | undefined,
): { from: string; to: string } | undefined {
  return sameOptionValue(key, before, after)
    ? undefined
    : { from: rawEntries(before), to: rawEntries(after) };
}

/** What a value of a split feature has on, in words: the option labels, "None" when nothing is. Undefined for other features. */
export function optionSummary(
  key: string,
  value: EntitlementValue | undefined,
): string | undefined {
  const rows = optionRows(key, value);
  if (!rows) return undefined;
  const on = rows
    .filter((r) => r.read.state !== 'off')
    .map((r) =>
      r.read.state === 'limited' ? `${r.line.label} (${recipeText(r.read)})` : r.line.label,
    );
  if (key === 'templates.stylesBlocked' && on.length === rows.length) return ALL_STYLES_TEXT;
  return on.length ? on.join(', ') : NO_OPTIONS_TEXT;
}
