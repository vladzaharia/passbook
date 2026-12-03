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

/** What `paper-slot` may touch: a content slot that is not locked. */
export const isEditableSlot = (type: string): boolean =>
  !LOCKED_SLOTS.has(type) && !DECOR_SLOTS.has(type);
