/** The org's edits to a design's slots (01 3.3): hide an optional slot, rebind it, retitle it. */
import type { Placed } from './frames.ts';
import type { Binding } from './schema-base.ts';

export interface SlotEdit {
  hide?: true;
  bind?: Binding;
  label?: string;
}
export type SlotEdits = ReadonlyMap<string, SlotEdit>;

/** The code slots are locked: an edit never reaches the door code or its typed form. */
const LOCKED = new Set(['code', 'typed']);
const BINDS = new Set(['text', 'lines', 'facts', 'list', 'chips', 'grid', 'barcode']);
const LABELS = new Set(['text', 'lines', 'grid', 'chips']);

/** The copy key a retitled slot reads its label from. */
export const editKey = (id: string): string => `edit.${id}`;

/** The labels the edits add, by copy key. */
export function editLabels(edits: SlotEdits | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, e] of edits ?? []) if (e.label) out[editKey(id)] = e.label;
  return out;
}

/** The placed slots after the edits; an id the design lacks is ignored. */
export function applyEdits(placed: Placed[], edits: SlotEdits | undefined): Placed[] {
  if (!edits || edits.size === 0) return placed;
  return placed.flatMap((p) => {
    const e = edits.get(p.slot.id);
    if (!e || LOCKED.has(p.slot.type)) return [p];
    if (e.hide) return [];
    const slot: Record<string, unknown> = { ...p.slot };
    if (e.bind && BINDS.has(p.slot.type)) slot.bind = e.bind;
    if (e.label && LABELS.has(p.slot.type)) slot.label = editKey(p.slot.id);
    return [{ ...p, slot: slot as unknown as Placed['slot'] }];
  });
}
