import type { EntitlementValue } from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_KEYS } from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import {
  isOptionKey,
  type OptionLine,
  readOption,
  sameValue,
  writeOption,
} from '@/shared/entitlement-options.ts';
import {
  type CellEdit,
  type CellEdits,
  isRemove,
  type Matrix,
  type SetValue,
} from './matrix-model.ts';
import type { CatalogPatch } from './queries.ts';

export type { CellEdits };

export interface Violation {
  rule: string;
  severity: 'error' | 'warning';
  message: string;
}

export const NO_EDITS: CellEdits = {};

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether two values of a feature are the same; the order of a split feature's list does not count. */
const sameFor = (key: string, a: EntitlementValue | undefined, b: EntitlementValue | undefined) =>
  isOptionKey(key) ? sameValue(a, b) : same(a, b);

/** Sets a cell. A value equal to `stored` (what the draft holds) is no edit and clears it. */
export function setEdit(
  edits: CellEdits,
  plan: string,
  key: string,
  value: SetValue,
  stored?: EntitlementValue | null,
): CellEdits {
  if (stored !== undefined && sameFor(key, value, stored)) return revertEdit(edits, plan, key);
  return { ...edits, [plan]: { ...edits[plan], [key]: value } };
}

/**
 * Puts one option line back to its stored state and leaves the other lines' edits on the key. The key's
 * edit goes when the result equals the stored value.
 */
export function revertOption(
  edits: CellEdits,
  plan: string,
  line: OptionLine,
  cell: { value: EntitlementValue | undefined; stored: EntitlementValue | undefined },
): CellEdits {
  const was = readOption(line, cell.stored);
  const next = writeOption(line, cell.value, was);
  return setEdit(edits, plan, line.key, next, cell.stored);
}

/** Drops one cell's edit; a plan left with none disappears. */
export function revertEdit(edits: CellEdits, plan: string, key: string): CellEdits {
  const { [key]: _gone, ...rest } = edits[plan] ?? {};
  const { [plan]: _plan, ...others } = edits;
  return Object.keys(rest).length ? { ...others, [plan]: rest } : others;
}

export const discardEdits = (): CellEdits => NO_EDITS;

export const editCount = (edits: CellEdits): number =>
  Object.values(edits).reduce((n, keys) => n + Object.keys(keys).length, 0);

/**
 * The PATCH body. A set value goes in `planValues` (`null` is "No limit"); a removal goes in `removeValues`.
 * Undefined when nothing changed.
 */
export function toPatch(edits: CellEdits): CatalogPatch | undefined {
  if (!editCount(edits)) return undefined;
  const planValues: Record<string, Record<string, unknown>> = {};
  const removeValues: Record<string, string[]> = {};
  for (const [plan, keys] of Object.entries(edits))
    for (const [key, edit] of Object.entries(keys as Record<string, CellEdit>)) {
      if (isRemove(edit)) removeValues[plan] = [...(removeValues[plan] ?? []), key];
      else planValues[plan] = { ...planValues[plan], [key]: edit };
    }
  return {
    ...(Object.keys(planValues).length ? { planValues } : {}),
    ...(Object.keys(removeValues).length ? { removeValues } : {}),
  };
}

/** Where a cell sits in `CellIssues`. */
export const cellId = (plan: string, key: string): string => `${plan}\u0000${key}`;

export interface CellIssue {
  severity: 'error' | 'warning';
  message: string;
}

export interface CellIssues {
  /** Violations placed on a cell, by `cellId`. */
  cells: ReadonlyMap<string, CellIssue[]>;
  /** The rest: shown as a list, they name no cell. */
  unplaced: Violation[];
}

/**
 * Violations name no cell, only text. Two shapes carry one: "<plan> has no pack for <key>" and
 * "<feature label>: <plan> gives less than <plan>". Everything else is unplaced.
 */
export function placeViolations(violations: readonly Violation[], matrix: Matrix): CellIssues {
  const cells = new Map<string, CellIssue[]>();
  const unplaced: Violation[] = [];
  const planIds = new Set(matrix.plans.map((p) => p.id));
  const labelKeys = new Map(ENTITLEMENT_KEYS.map((k) => [ENTITLEMENT_LABEL[k].toLowerCase(), k]));
  const put = (plan: string, key: string, v: Violation) =>
    cells.set(cellId(plan, key), [
      ...(cells.get(cellId(plan, key)) ?? []),
      { severity: v.severity, message: v.message },
    ]);
  for (const v of violations) {
    const pack = /^(\S+) has no pack for (\S+)$/.exec(v.message);
    const less = /^(.+): (\S+) gives less than \S+$/.exec(v.message);
    const key = pack ? pack[2] : less ? labelKeys.get((less[1] ?? '').toLowerCase()) : undefined;
    const plan = pack ? pack[1] : less?.[2];
    if (plan && key && planIds.has(plan) && (ENTITLEMENT_KEYS as string[]).includes(key))
      put(plan, key, v);
    else unplaced.push(v);
  }
  return { cells, unplaced };
}

export interface ReviewItem {
  plan: string;
  planName: string;
  key: string;
  label: string;
  from: string;
  to: string;
  /** Someone else changed the stored value under this edit. */
  changed?: string;
}

/** The unsaved changes for the review step: plan, feature, from to. One item per feature, not per option line. */
export function reviewItems(matrix: Matrix): ReviewItem[] {
  const seen = new Set<string>();
  return matrix.areas.flatMap((a) =>
    a.rows.flatMap((r) =>
      r.cells.flatMap((c, i) => {
        const id = cellId(c.plan, r.key);
        if (!(r.option ? !sameFor(r.key, c.value, c.stored) : c.pending) || seen.has(id)) return [];
        seen.add(id);
        return [
          {
            plan: c.plan,
            planName: matrix.plans[i]?.name ?? c.plan,
            key: r.key,
            label: r.parentLabel,
            from: c.storedText,
            to: c.text,
          },
        ];
      }),
    ),
  );
}
