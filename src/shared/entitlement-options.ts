import { PASS_STYLES } from '@/passkit/types.ts';
import { listMatches } from '@/shared/contracts/entitlements/registry.ts';
import {
  type EntitlementKey,
  type EntitlementValue,
  entitlementDef,
} from '@/shared/contracts/entitlements.ts';
import { CONNECTOR_NAME, connectorName } from '@/shared/copy/connectors.ts';
import {
  ALL_CONNECTORS_LABEL,
  ALL_STYLES_TEXT,
  LEVEL_OPTION_LABEL,
  NO_OPTIONS_TEXT,
  OPTION_FEATURE_LABEL,
  OPTION_LOCK_TEXT,
  PASS_STYLE_LABEL,
} from '@/shared/copy/entitlement-options.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';

/** A feature whose one value bundles several options is shown as one line per option. */
export const OPTION_KEYS = [
  'nfc',
  'scanning.rules',
  'api',
  'templates.stylesBlocked',
  'connectors',
] as const satisfies readonly EntitlementKey[];

export type OptionState = 'on' | 'off' | 'limited';
export type OptionLock = keyof typeof OPTION_LOCK_TEXT;

/** One option of a feature; `id` is unique across features. */
export interface OptionLine {
  id: string;
  key: EntitlementKey;
  label: string;
  /** A level option: the level it stands for. */
  level?: string;
  /** The lowest level: always on, never changes. */
  base?: boolean;
  /** A pass style option. */
  style?: string;
  /** A connector option: `*` for All connectors, else the type. */
  connector?: string;
}

export interface OptionRead {
  state: OptionState;
  /** Recipe names, when limited. */
  recipes: string[];
  locked?: OptionLock;
}

export interface OptionChoice {
  state: OptionState;
  recipes?: readonly string[];
}

const STYLES: readonly string[] = PASS_STYLES;
const TYPES = Object.keys(CONNECTOR_NAME);

export const isOptionKey = (key: string): key is (typeof OPTION_KEYS)[number] =>
  (OPTION_KEYS as readonly string[]).includes(key);

/** The options of a feature in display order; undefined for a feature that is not split. */
export function optionLines(key: string): OptionLine[] | undefined {
  if (!isOptionKey(key)) return undefined;
  if (key === 'templates.stylesBlocked')
    return STYLES.map((style) => ({
      id: `${key}#${style}`,
      key,
      style,
      label: PASS_STYLE_LABEL[style as keyof typeof PASS_STYLE_LABEL] ?? style,
    })).sort((a, b) => a.label.localeCompare(b.label));
  if (key === 'connectors')
    return [
      { id: `${key}#*`, key, connector: '*', label: ALL_CONNECTORS_LABEL },
      ...TYPES.map((type) => ({
        id: `${key}#${type}`,
        key,
        connector: type,
        label: connectorName(type) ?? type,
      })),
    ];
  const def = entitlementDef(key);
  if (def.kind !== 'level') return undefined;
  return def.levels.flatMap((level, i) => {
    const label = LEVEL_OPTION_LABEL[key]?.[level];
    return label === undefined
      ? []
      : [{ id: `${key}#${level}`, key, level, label, ...(i === 0 ? { base: true } : {}) }];
  });
}

/** A connector option that can be limited to some recipes. */
export const canLimit = (line: OptionLine): boolean =>
  line.connector !== undefined && line.connector !== '*';

const levelsOf = (key: EntitlementKey): readonly string[] => {
  const def = entitlementDef(key);
  return def.kind === 'level' ? def.levels : [];
};

const list = (value: EntitlementValue | undefined): string[] => (Array.isArray(value) ? value : []);
const typeOf = (entry: string): string => entry.split('/')[0] ?? entry;
const levelAt = (key: EntitlementKey, value: EntitlementValue | undefined): number =>
  typeof value === 'string' ? levelsOf(key).indexOf(value) : -1;

/** Whether a block-list entry blocks the style: the server's own match (`*`, the style, `style/*`). */
const blocks = (entry: string, style: string): boolean => listMatches(style).includes(entry);

/** The heading of a feature: for a split feature the one that fits its option lines. */
export const featureLabel = (key: EntitlementKey): string =>
  OPTION_FEATURE_LABEL[key] ?? ENTITLEMENT_LABEL[key];

/** An option's state in a feature's value. */
export function readOption(line: OptionLine, value: EntitlementValue | undefined): OptionRead {
  if (line.level !== undefined) {
    if (line.base) return { state: 'on', recipes: [], locked: 'base' };
    const own = levelsOf(line.key).indexOf(line.level);
    return { state: levelAt(line.key, value) >= own ? 'on' : 'off', recipes: [] };
  }
  const entries = list(value);
  const all = entries.includes('*');
  const style = line.style;
  if (style !== undefined)
    return { state: entries.some((e) => blocks(e, style)) ? 'off' : 'on', recipes: [] };
  if (line.connector === '*') return { state: all ? 'on' : 'off', recipes: [] };
  const type = line.connector ?? '';
  if (all) return { state: 'on', recipes: [], locked: 'all' };
  if (listMatches(type).some((m) => entries.includes(m))) return { state: 'on', recipes: [] };
  const recipes = entries
    .filter((e) => e.startsWith(`${type}/`))
    .map((e) => e.slice(type.length + 1));
  return recipes.length ? { state: 'limited', recipes } : { state: 'off', recipes: [] };
}

const sorted = (xs: readonly string[]): string => [...new Set(xs)].sort().join('\u0000');

export const sameRead = (a: OptionRead, b: OptionRead): boolean =>
  a.state === b.state && sorted(a.recipes) === sorted(b.recipes);

/** Deep equality of two feature values; the order of a list does not count. */
export function sameValue(
  a: EntitlementValue | undefined,
  b: EntitlementValue | undefined,
): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && sorted(a) === sorted(b);
  return JSON.stringify(a) === JSON.stringify(b);
}

/** How an option reads in "Was" and in a cell's label. */
export const optionText = (r: OptionRead): string =>
  r.state === 'limited' ? `Limited: ${r.recipes.join(', ')}` : r.state === 'on' ? 'On' : 'Off';

export const lockText = (reason: OptionLock): string => OPTION_LOCK_TEXT[reason];

/** The recipes of a Limited choice: trimmed, no empty, no duplicates. */
const cleanRecipes = (recipes: readonly string[] | undefined): string[] => [
  ...new Set((recipes ?? []).map((r) => r.trim()).filter(Boolean)),
];

/** Recipe names typed as text, separated by commas or lines. */
export const parseRecipes = (text: string): string[] => cleanRecipes(text.split(/[,\n]/));

/**
 * The feature's new value after an option is set; the same value when the option already reads as
 * chosen or is locked. Levels: on is at least that level, off is the level just below it, so a higher
 * option implies the lower ones. Lists keep their entries in order, replace a type's entries in place and
 * append new ones. Entries this build does not know are kept.
 */
export function writeOption(
  line: OptionLine,
  value: EntitlementValue | undefined,
  to: OptionChoice,
): EntitlementValue {
  const recipes = to.state === 'limited' ? cleanRecipes(to.recipes) : [];
  const choice: OptionState = to.state === 'limited' && recipes.length === 0 ? 'off' : to.state;
  const current = readOption(line, value);
  const same = current.locked !== undefined || sameRead(current, { state: choice, recipes });
  if (line.level !== undefined) {
    const levels = levelsOf(line.key);
    if (same && value !== undefined) return value;
    const at = levelAt(line.key, value);
    const own = levels.indexOf(line.level);
    const next = choice === 'on' ? Math.max(at, own) : Math.min(at, own - 1);
    return levels[Math.max(next, 0)] ?? levels[0] ?? '';
  }
  const entries = list(value);
  if (same) return value ?? entries;
  if (line.style !== undefined) {
    const style = line.style;
    if (choice === 'off') return [...entries, style];
    const others = STYLES.filter(
      (s) => s !== style && !entries.some((e) => e !== '*' && blocks(e, s)),
    );
    return entries.flatMap((e) => (e === '*' ? others : blocks(e, style) ? [] : [e]));
  }
  const unknown = entries.filter((e) => e !== '*' && !TYPES.includes(typeOf(e)));
  if (line.connector === '*') return choice === 'on' ? ['*', ...unknown] : [...unknown, ...TYPES];
  const type = line.connector ?? '';
  const fresh =
    choice === 'on' ? [type] : choice === 'limited' ? recipes.map((r) => `${type}/${r}`) : [];
  const at = entries.findIndex((e) => typeOf(e) === type);
  if (at < 0) return [...entries, ...fresh];
  return [
    ...entries.slice(0, at),
    ...fresh,
    ...entries.slice(at).filter((e) => typeOf(e) !== type),
  ];
}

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
      r.read.state === 'limited' ? `${r.line.label} (${r.read.recipes.join(', ')})` : r.line.label,
    );
  if (key === 'templates.stylesBlocked' && on.length === rows.length) return ALL_STYLES_TEXT;
  return on.length ? on.join(', ') : NO_OPTIONS_TEXT;
}
