import { Glyph } from '../glyphs.tsx';
import type { SlotWords } from '../words.ts';

/** The verdict disc for a slot, or the dashed reading ring; nothing for idle and review. */
export function SlotMark({ w }: { w: SlotWords }) {
  if (w.slot.glyph) return <Glyph name={w.slot.glyph} />;
  if (w.slot.kind === 'reading') return <div className="ld" aria-hidden="true" />;
  return null;
}
