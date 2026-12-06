import type { ScanInput } from '../../machine/types.ts';
import { type CheckingGlyph, CheckingTicket, useCheckingSince } from './checking-ticket.tsx';
import './checking-slot.css';

/** The staff input glyph: a tag read, the camera, a reader, or a typed code. */
export function checkingGlyphOf(input: ScanInput | undefined): CheckingGlyph {
  if (!input) return 'camera';
  if (input.tag || input.method === 'nfc') return 'tag';
  if (input.method === 'camera') return 'camera';
  return input.method === 'manual' ? 'typed' : 'reader';
}

/**
 * The checking indicator in the card slot, where the verdict will land: the sheet above the dock on a
 * handheld, the result pane on a wide screen. `since` is the loop's own stamp, so a remount keeps the clock.
 */
export function CheckingSlot({
  since,
  input,
  offline = false,
}: {
  since?: number;
  input?: ScanInput;
  offline?: boolean;
}) {
  const stamp = useCheckingSince(true);
  return (
    <div className="scan-checking-slot" data-testid="scan-checking">
      <CheckingTicket
        since={since ?? stamp ?? Date.now()}
        glyph={checkingGlyphOf(input)}
        offline={offline}
      />
    </div>
  );
}
