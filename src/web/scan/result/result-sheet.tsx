import { type CSSProperties, type ReactNode, useRef, useState } from 'react';
import { CueSlotContext } from './cue-slot.tsx';
import { useScrollCue } from './use-scroll-cue.ts';
import { useSheetDetent } from './use-sheet-detent.ts';
import './result-sheet.css';

type SheetStyle = CSSProperties & { '--sheet-drag'?: string };

/**
 * The verdict card as a bottom sheet joined to the input bar, with its actions under the verdict. Compact (248 px max) is the door's
 * glance; the grabber pulls it to expanded, or down to retract it. The card inside is unchanged and
 * paints at frame 0: only the sheet's own slide animates, never the verdict text.
 */
export function ResultSheet({
  children,
  actions,
  onRetract,
  resetKey,
}: {
  children: ReactNode;
  /** The action row under the verdict: Done, Let in, approval, Undo. Empty draws nothing. */
  actions?: ReactNode;
  /** Changes with each scan: a new card swaps in at the compact detent. */
  resetKey?: string | number | undefined;
  /** Present when the verdict may be dismissed by a swipe down. */
  onRetract?: (() => void) | undefined;
}) {
  const { detent, drag, handlers, setDetent } = useSheetDetent(Boolean(onRetract), onRetract);
  const body = useRef<HTMLDivElement>(null);
  useScrollCue(body);
  const seen = useRef(resetKey);
  if (seen.current !== resetKey) {
    seen.current = resetKey;
    if (detent !== 'compact') setDetent('compact');
  }
  // After the first slide in, a replacing card swaps in place with a fade instead of sliding again.
  const [settled, setSettled] = useState(false);
  const [cueEl, setCueEl] = useState<HTMLElement | null>(null);
  const style: SheetStyle = drag ? { '--sheet-drag': `${drag}px` } : {};
  return (
    <CueSlotContext.Provider value={{ el: cueEl }}>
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
        <div className="lcr-slot" ref={setCueEl} />
        <button
          type="button"
          className="scan-result-grab"
          aria-label="Result details"
          aria-expanded={detent === 'expanded'}
          onKeyUp={(e) => {
            if (e.key === ' ') e.preventDefault();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setDetent(detent === 'compact' ? 'expanded' : 'compact');
            }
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
        <div ref={body} className="scan-sheet-body">
          {children}
        </div>
        <div className="scan-sheet-actions scan-dock-row" data-testid="scan-sheet-actions">
          {actions}
        </div>
      </div>
    </CueSlotContext.Provider>
  );
}
