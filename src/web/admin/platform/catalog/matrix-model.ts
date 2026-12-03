import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  type EntitlementValue,
  entitlementDef,
  parseEntitlementValue,
} from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import {
  isOptionKey,
  type OptionLine,
  type OptionRead,
  optionLines,
  optionText,
  readOption,
  sameRead,
  sameValue,
} from '@/shared/entitlement-options.ts';
import { FEATURE_GROUPS, isOff } from '@/web/admin/orgs/features/values.ts';
import { formatCell } from './cell-format.ts';
import type { CatalogDraft } from './queries.ts';

/** A value an edit can set; `null` is "No limit", for a limit. */
export type SetValue = EntitlementValue;

/** An edit that removes the plan's value. Not the same as the value `null`, which is "No limit". */
export const REMOVE = Object.freeze({ remove: true as const });

export type CellEdit = SetValue | typeof REMOVE;

export const isRemove = (edit: CellEdit): edit is typeof REMOVE => edit === REMOVE;

/** Unsaved cell edits by plan, then key. */
export type CellEdits = Readonly<Record<string, Readonly<Record<string, CellEdit>>>>;

export interface MatrixPlan {
  id: string;
  name: string;
  /** Plan icon id: the plan's own key, else its id. */
  iconId: string;
}

/** What an option line's cell shows: its own state, read from the feature's value. */
export interface OptionCell {
  read: OptionRead;
  text: string;
  baseText: string;
  storedText: string;
}

export interface MatrixCell {
  plan: string;
  /** The value shown: an unsaved edit, else the draft's. Undefined when the plan has none. */
  value: EntitlementValue | undefined;
  /** What the draft holds, without unsaved edits. */
  stored: EntitlementValue | undefined;
  /** The published version's value. */
  base: EntitlementValue | undefined;
  /** Differs from the published version. */
  edited: boolean;
  /** Changed locally and not saved yet. */
  pending: boolean;
  /** The feature's value as text. An option line's own text is in `option`. */
  text: string;
  baseText: string;
  storedText: string;
  off: boolean;
  /** Set on an option line's cell; `edited`, `pending` and `off` are then the option's own. */
  option?: OptionCell;
}

export interface MatrixRow {
  /** Unique among rows: the key, or the option line's id. */
  id: string;
  /** The feature's key; an option line shares its feature's. */
  key: EntitlementKey;
  label: string;
  /** The feature's own label. */
  parentLabel: string;
  /** Set when the row is one option of a feature. */
  option?: OptionLine;
  kind: ReturnType<typeof entitlementDef>['kind'];
  cells: MatrixCell[];
  /** The plans do not all have the same value. */
  differsByPlan: boolean;
}

export interface PlanCount {
  plan: string;
  on: number;
  total: number;
}

export interface MatrixArea {
  title: string;
  rows: MatrixRow[];
  counts: PlanCount[];
  edited: number;
}

export interface Matrix {
  plans: MatrixPlan[];
  areas: MatrixArea[];
}

export type MatrixFilter = 'all' | 'differ' | 'edited';

const OTHER = 'Other';
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Ladder plans in catalog rank order; plans off the ladder have no column. */
export function matrixPlans(draft: Pick<CatalogDraft, 'plans'>): MatrixPlan[] {
  return [...draft.plans]
    .filter((p) => p.rank !== null)
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
    .map((p) => ({ id: p.id, name: p.name, iconId: p.iconKey ?? p.id }));
}

function planValue(
  values: CatalogDraft['planValues'] | undefined,
  plan: string,
  key: EntitlementKey,
): EntitlementValue | undefined {
  const raw = values?.[plan]?.[key];
  return raw === undefined ? undefined : parseEntitlementValue(key, raw);
}

/** Area title for a key; a key with no group falls into "Other". */
const areaOf = (key: EntitlementKey): string =>
  FEATURE_GROUPS.find((g) => g.keys.includes(key))?.title ?? OTHER;

function areaOfRows(title: string, rows: MatrixRow[], plans: readonly MatrixPlan[]): MatrixArea {
  return {
    title,
    rows,
    counts: plans.map((p, i) => ({
      plan: p.id,
      on: rows.filter((r) => !r.cells[i]?.off).length,
      total: rows.length,
    })),
    edited: rows.reduce((n, r) => n + r.cells.filter((c) => c.edited).length, 0),
  };
}

/** One option line of a feature: each cell reads its own state from the feature's value. */
function optionRow(
  line: OptionLine,
  parentLabel: string,
  parent: MatrixCell[],
  hasBase: boolean,
): MatrixRow {
  const cells = parent.map((c): MatrixCell => {
    const read = readOption(line, c.value);
    const stored = readOption(line, c.stored);
    const base = readOption(line, c.base);
    return {
      ...c,
      edited: hasBase && !sameRead(read, base),
      pending: !sameRead(read, stored),
      off: read.state === 'off',
      option: {
        read,
        text: optionText(read),
        baseText: optionText(base),
        storedText: optionText(stored),
      },
    };
  });
  const first = cells[0]?.option?.read;
  return {
    id: line.id,
    key: line.key,
    label: line.label,
    parentLabel,
    option: line,
    kind: entitlementDef(line.key).kind,
    cells,
    differsByPlan: cells.some((c) => first && c.option && !sameRead(c.option.read, first)),
  };
}

/**
 * Areas, rows and one cell per plan column. `base` is the published version the draft started from
 * (none: nothing counts as edited); `edits` overlays unsaved changes.
 */
export function buildMatrix(input: {
  draft: Pick<CatalogDraft, 'plans' | 'planValues'>;
  base?: Pick<CatalogDraft, 'planValues'> | null | undefined;
  edits?: CellEdits | undefined;
}): Matrix {
  const plans = matrixPlans(input.draft);
  const byArea = new Map<string, MatrixRow[]>();
  for (const key of ENTITLEMENT_KEYS) {
    const eq = isOptionKey(key) ? sameValue : same;
    const cells = plans.map((p): MatrixCell => {
      const stored = planValue(input.draft.planValues, p.id, key);
      const edit = input.edits?.[p.id]?.[key];
      const value = edit === undefined ? stored : isRemove(edit) ? undefined : edit;
      const base = input.base ? planValue(input.base.planValues, p.id, key) : undefined;
      return {
        plan: p.id,
        value,
        stored,
        base,
        edited: input.base ? !eq(value, base) : false,
        pending: edit !== undefined && !eq(value, stored),
        text: formatCell(key, value),
        baseText: formatCell(key, base),
        storedText: formatCell(key, stored),
        off: isOff(key, value),
      };
    });
    const parentLabel = ENTITLEMENT_LABEL[key];
    const lines = optionLines(key);
    const rows: MatrixRow[] = lines
      ? lines.map((line) => optionRow(line, parentLabel, cells, !!input.base))
      : [
          {
            id: key,
            key,
            label: parentLabel,
            parentLabel,
            kind: entitlementDef(key).kind,
            cells,
            differsByPlan: cells.some((c) => !same(c.value, cells[0]?.value)),
          },
        ];
    const title = areaOf(key);
    byArea.set(title, [...(byArea.get(title) ?? []), ...rows]);
  }
  const order = [...FEATURE_GROUPS.map((g) => g.title), OTHER];
  return {
    plans,
    areas: order.flatMap((t) => {
      const rows = byArea.get(t);
      return rows ? [areaOfRows(t, rows, plans)] : [];
    }),
  };
}

/** Edited cells in the whole matrix, for the "Edited N" segment. */
export const editedCount = (m: Matrix): number => m.areas.reduce((n, a) => n + a.edited, 0);

/** Rows that pass the filter and the label search; empty areas drop out and counts follow the rows. */
export function filterMatrix(m: Matrix, opts: { filter?: MatrixFilter; query?: string }): Matrix {
  const q = (opts.query ?? '').trim().toLowerCase();
  const pass = (r: MatrixRow) =>
    (opts.filter !== 'differ' || r.differsByPlan) &&
    (opts.filter !== 'edited' || r.cells.some((c) => c.edited)) &&
    (q === '' ||
      r.label.toLowerCase().includes(q) ||
      r.parentLabel.toLowerCase().includes(q) ||
      r.key.toLowerCase().includes(q));
  return {
    plans: m.plans,
    areas: m.areas.flatMap((a) => {
      const rows = a.rows.filter(pass);
      return rows.length ? [areaOfRows(a.title, rows, m.plans)] : [];
    }),
  };
}
