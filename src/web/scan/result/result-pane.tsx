import type { ReactNode } from 'react';
import './result-pane.css';

/**
 * The result on wide screens (from the console floor): a side pane beside the camera, 400 px, 440 from
 * 1180. The verdict card docks at the top, Recent follows, and thermal or other notes sit above the card.
 * The card inside is the same one the sheet holds; only the container differs.
 */
export function ResultPane({
  children,
  recent,
  note,
}: {
  children?: ReactNode;
  recent?: ReactNode;
  note?: ReactNode;
}) {
  return (
    <aside className="scan-pane" data-testid="scan-pane" aria-label="Result">
      {note}
      {children}
      {recent ? <section className="scan-pane-recent">{recent}</section> : null}
    </aside>
  );
}
