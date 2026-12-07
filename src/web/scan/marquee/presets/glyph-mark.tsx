import { Glyph } from '../glyphs.tsx';
import { ReadingTicket } from '../reading-ticket.tsx';
import type { SlotWords } from '../words.ts';

/** The verdict disc for a slot, or the reading ticket; nothing for idle and review. */
export function SlotMark({ w }: { w: SlotWords }) {
  if (w.slot.glyph) return <Glyph name={w.slot.glyph} />;
  if (w.slot.kind === 'reading') return <ReadingTicket small />;
  return null;
}
