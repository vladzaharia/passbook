import { Glyph } from '../glyphs.tsx';
import { ReadingTicket } from '../reading-ticket.tsx';
import type { SlotWords } from '../words.ts';

/** The check with its amber dot: a partial is a check that is not quite done. */
export function PartialMark({
  partial,
  children,
}: {
  partial?: boolean | undefined;
  children: React.ReactNode;
}) {
  return partial ? (
    <span className="gwrap" data-partial="">
      {children}
    </span>
  ) : (
    children
  );
}

/** The verdict disc for a slot, or the reading ticket; nothing for idle and review. */
export function SlotMark({ w, partial }: { w: SlotWords; partial?: boolean | undefined }) {
  if (w.slot.glyph)
    return (
      <PartialMark partial={partial && w.slot.kind === 'in'}>
        <Glyph name={w.slot.glyph} />
      </PartialMark>
    );
  if (w.slot.kind === 'reading') return <ReadingTicket small />;
  return null;
}
