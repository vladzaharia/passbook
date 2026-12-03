import {
  type EntitlementKey,
  type EntitlementValue,
  entitlementDef,
} from '@/shared/contracts/entitlements.ts';
import { CONNECTOR_NAME, connectorName } from '@/shared/copy/connectors.ts';
import {
  ALL_CONNECTORS_LABEL,
  LEVEL_OPTION_LABEL,
  OPTION_LOCK_TEXT,
  PASS_STYLE_LABEL,
} from '@/shared/copy/entitlement-options.ts';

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

const STYLES = Object.keys(PASS_STYLE_LABEL);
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
      label: PASS_STYLE_LABEL[style as keyof typeof PASS_STYLE_LABEL],
    }));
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

/** An option's state in a feature's value. */
export function readOption(line: OptionLine, value: EntitlementValue | undefined): OptionRead {
  if (line.level !== undefined) {
    if (line.base) return { state: 'on', recipes: [], locked: 'base' };
    const own = levelsOf(line.key).indexOf(line.level);
    return { state: levelAt(line.key, value) >= own ? 'on' : 'off', recipes: [] };
  }
  const entries = list(value);
  const all = entries.includes('*');
  if (line.style !== undefined)
    return { state: all || entries.includes(line.style) ? 'off' : 'on', recipes: [] };
  if (line.connector === '*') return { state: all ? 'on' : 'off', recipes: [] };
  const type = line.connector ?? '';
  if (all) return { state: 'on', recipes: [], locked: 'all' };
  if (entries.includes(type) || entries.includes(`${type}/*`)) return { state: 'on', recipes: [] };
  const recipes = entries
    .filter((e) => e.startsWith(`${type}/`))
    .map((e) => e.slice(type.length + 1));
  return recipes.length ? { state: 'limited', recipes } : { state: 'off', recipes: [] };
}

export const sameRead = (a: OptionRead, b: OptionRead): boolean =>
  a.state === b.state && a.recipes.join(',') === b.recipes.join(',');

/** How an option reads in "Was" and in a cell's label. */
export const optionText = (r: OptionRead): string =>
  r.state === 'limited' ? `Limited: ${r.recipes.join(', ')}` : r.state === 'on' ? 'On' : 'Off';

export const lockText = (reason: OptionLock): string => OPTION_LOCK_TEXT[reason];

/**
 * The feature's new value after an option is set. Levels: on is at least that level, off is the level
 * just below it, so a higher option implies the lower ones. Entries this build does not know are kept.
 */
export function writeOption(
  line: OptionLine,
  value: EntitlementValue | undefined,
  to: OptionChoice,
): EntitlementValue {
  if (line.level !== undefined) {
    const levels = levelsOf(line.key);
    const at = levelAt(line.key, value);
    const own = levels.indexOf(line.level);
    const next = to.state === 'on' ? Math.max(at, own) : Math.min(at, own - 1);
    return levels[Math.max(next, 0)] ?? levels[0] ?? '';
  }
  const entries = list(value);
  if (line.style !== undefined) {
    const style = line.style;
    if (to.state === 'off')
      return entries.includes('*') || entries.includes(style) ? entries : [...entries, style];
    if (!entries.includes('*')) return entries.filter((e) => e !== style);
    return [
      ...entries.filter((e) => e !== '*'),
      ...STYLES.filter((s) => s !== style && !entries.includes(s)),
    ];
  }
  const unknown = entries.filter((e) => e !== '*' && !TYPES.includes(typeOf(e)));
  if (line.connector === '*') return to.state === 'on' ? ['*', ...unknown] : [...unknown, ...TYPES];
  const type = line.connector ?? '';
  if (entries.includes('*')) return entries;
  const rest = entries.filter((e) => typeOf(e) !== type);
  if (to.state === 'off') return rest;
  if (to.state === 'limited') return [...rest, ...(to.recipes ?? []).map((r) => `${type}/${r}`)];
  return entries.includes(type) || entries.includes(`${type}/*`) ? entries : [...rest, type];
}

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
  const rows = optionLines(key)?.map((line) => ({ line, read: readOption(line, value) }));
  if (!rows || key !== 'connectors') return rows;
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
