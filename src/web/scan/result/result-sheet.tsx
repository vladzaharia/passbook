import { type CSSProperties, type ReactNode, useState } from 'react';
import { useSheetDetent } from './use-sheet-detent.ts';
import './result-sheet.css';

type SheetStyle = CSSProperties & { '--sheet-drag'?: string };

/**
 * The verdict card as a bottom sheet joined to the input bar. Compact (248 px max) is the door's
 * glance; the grabber pulls it to expanded, or down to retract it. The card inside is unchanged and
 * paints at frame 0: only the sheet's own slide animates, never the verdict text.
 */
export function ResultSheet({
  children,
  onRetract,
}: {
  children: ReactNode;
  /** Present when the verdict may be dismissed by a swipe down. */
  onRetract?: (() => void) | undefined;
}) {
  const { detent, drag, handlers, setDetent } = useSheetDetent(Boolean(onRetract), onRetract);
  // After the first slide in, a replacing card swaps in place with a fade instead of sliding again.
  const [settled, setSettled] = useState(false);
  const style: SheetStyle = drag ? { '--sheet-drag': `${drag}px` } : {};
  return (
    <div
      className="scan-sheet"
      data-testid="scan-sheet"
      data-detent={detent}
      data-dragging={drag !== null ? '' : undefined}
      data-settled={settled ? '' : undefined}
      style={style}
      onAnimationEnd={(e) => {
        if (e.animationName === 'scan-sheet-in') setSettled(true);
      }}
    >
      <button
        type="button"
        className="scan-result-grab"
        aria-label={detent === 'compact' ? 'Expand' : 'Collapse'}
        aria-expanded={detent === 'expanded'}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') setDetent('expanded');
          if (e.key === 'ArrowDown') {
            if (detent === 'expanded') setDetent('compact');
            else onRetract?.();
          }
        }}
        {...handlers}
      >
        <i />
      </button>
      {children}
    </div>
  );
}
