import { type ReactNode, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { COACH_EXTRA_COPY } from './copy.ts';
import { Pictogram } from './pictogram.tsx';
import type { CoachView } from './view.ts';
import './practice.css';
import './practice-sheets.css';

const GAP = 8;

/** Where the PIN tray starts, from the bottom of the screen; null while none is up. Found by its hook wherever it mounts. */
function useTrayTop(): number | null {
  const [bottom, setBottom] = useState<number | null>(null);
  useLayoutEffect(() => {
    let tray: HTMLElement | null = null;
    const sizes = new ResizeObserver(() => place());
    function place() {
      const found = document.querySelector<HTMLElement>('[data-scan-tray]');
      if (found !== tray) {
        if (tray) sizes.unobserve(tray);
        tray = found;
        if (tray) sizes.observe(tray);
      }
      // Layout height and the keyboard inset, not the rect: the tray slides in with a transform.
      setBottom(
        tray ? tray.offsetHeight + (Number.parseFloat(getComputedStyle(tray).bottom) || 0) : null,
      );
    }
    place();
    const mounts = new MutationObserver(place);
    mounts.observe(document.body, { childList: true, subtree: true });
    return () => {
      mounts.disconnect();
      sizes.disconnect();
    };
  }, []);
  return bottom;
}

/**
 * The coach while Casey's approval is held (spec 3.6). With the PIN tray up, one line
 * sits just above it, portalled one layer over the tray (z 51 against 50); it only reads, so a tap
 * never leaves the PIN dialog. Before the tray opens, the usual compact coach.
 */
export function HeldCoach({ view, children }: { view: CoachView; children: ReactNode }) {
  const trayTop = useTrayTop();
  if (trayTop === null) return children;
  return createPortal(
    <div
      className="scan-coach-held"
      style={{ insetBlockEnd: `${trayTop + GAP}px` }}
      data-testid="coach-held"
    >
      <p className="scan-coach-held-line">
        <span className="scan-coach-count">{view.counter}</span>
        <Pictogram name={view.icon} size={18} outline />
        <span>{COACH_EXTRA_COPY.approvalHeld}</span>
      </p>
    </div>,
    document.body,
  );
}
