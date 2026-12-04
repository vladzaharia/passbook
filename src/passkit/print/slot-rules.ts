import type { SlotType } from './schema-slots.ts';

/** Never edited: the door code and its typed copy, the footer (03 3.6). */
export const LOCKED_SLOTS: ReadonlySet<string> = new Set(['code', 'typed', 'credit', 'meta']);

/** Draw the design's look or hold blocks, not content: no row, no edit. */
export const DECOR_SLOTS: ReadonlySet<string> = new Set<SlotType | string>([
  'fill',
  'art',
  'motif',
  'perf',
  'fold',
  'rule',
  'buddy',
  'gauge',
  'region',
  'back',
]);

/** The slot types that may carry `ink`: decor only, never text, the code zone or a region. */
export const INK_SLOTS: ReadonlySet<string> = new Set(['fill', 'art', 'motif', 'rule']);

/** Whether a slot draws in `ink`: one with no `ink` draws in both. */
export const drawsIn = (slot: { ink?: 'colour' | 'mono' }, ink: 'colour' | 'mono'): boolean =>
  slot.ink === undefined || slot.ink === ink;

/** What `paper-slot` may touch: a content slot that is not locked. */
export const isEditableSlot = (type: string): boolean =>
  !LOCKED_SLOTS.has(type) && !DECOR_SLOTS.has(type);

/** A door credential in an expression. */
export const SERIAL = /\bpass\.serial\w*\b/;

/** What the save check refuses of an edit on a slot of this type, by issue code: the one rule the design switch prunes with too. */
export function slotEditRefusal(
  type: string,
  edit: { expr?: string | undefined },
): 'PAPER_SLOT_LOCKED' | 'PAPER_SLOT_DECOR' | 'PAPER_SECOND_CODE' | undefined {
  if (LOCKED_SLOTS.has(type)) return 'PAPER_SLOT_LOCKED';
  if (!isEditableSlot(type)) return 'PAPER_SLOT_DECOR';
  if (type === 'barcode' && edit.expr !== undefined && SERIAL.test(edit.expr))
    return 'PAPER_SECOND_CODE';
  return undefined;
}
