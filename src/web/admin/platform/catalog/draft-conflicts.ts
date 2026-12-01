import { type CellIssue, cellId } from './draft-edits.ts';
import type { CellEdits, Matrix, MatrixCell } from './matrix-model.ts';

/** A cell edited here whose stored value changed while it was open. */
export interface ChangedCell {
  was: string;
  now: string;
  yours: string;
}

export type ChangedCells = Readonly<Record<string, ChangedCell>>;

export const changedMessage = (c: ChangedCell): string =>
  `Changed by someone else: was ${c.was}, now ${c.now}, yours ${c.yours}`;

const cells = (m: Matrix): Map<string, MatrixCell> =>
  new Map(
    m.areas.flatMap((a) => a.rows.flatMap((r) => r.cells.map((c) => [cellId(c.plan, r.key), c]))),
  );

/** Edits (already rebased onto `fresh`) whose cell's stored value differs between `before` and `fresh`. */
export function changedUnderEdits(rebased: CellEdits, before: Matrix, fresh: Matrix): ChangedCells {
  const old = cells(before);
  const now = cells(fresh);
  const out: Record<string, ChangedCell> = {};
  for (const [plan, keys] of Object.entries(rebased))
    for (const key of Object.keys(keys)) {
      const id = cellId(plan, key);
      const a = old.get(id);
      const b = now.get(id);
      if (!a || !b || JSON.stringify(a.stored) === JSON.stringify(b.stored)) continue;
      out[id] = { was: a.storedText, now: b.storedText, yours: a.text };
    }
  return out;
}

/** The cells' issues with each still-edited changed cell added as a warning. */
export function withChanged(
  issues: ReadonlyMap<string, CellIssue[]>,
  changed: ChangedCells,
  edits: CellEdits,
): ReadonlyMap<string, CellIssue[]> {
  const out = new Map(issues);
  for (const [id, c] of Object.entries(changed)) {
    const [plan = '', key = ''] = id.split('\u0000');
    if (edits[plan]?.[key] === undefined) continue;
    out.set(id, [...(out.get(id) ?? []), { severity: 'warning', message: changedMessage(c) }]);
  }
  return out;
}
