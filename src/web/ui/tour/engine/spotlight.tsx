import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Box } from './targets.ts';

/** How far the cutout and ring sit outside the target. */
export const SPOT_PAD = 6;

interface Cut {
  key: number;
  box: Box;
}

const grow = (b: Box): Box => ({
  top: b.top - SPOT_PAD,
  left: b.left - SPOT_PAD,
  width: b.width + SPOT_PAD * 2,
  height: b.height + SPOT_PAD * 2,
  radius: b.radius + 4,
});

const openPopover = (el: HTMLDivElement | null) => {
  // Showing an open popover throws, and so does a browser without popovers.
  if (el?.showPopover && !el.matches(':popover-open')) el.showPopover();
};

/**
 * The scrim with a rounded cutout over the target and a 2 px ring. The ring moves to the next
 * target by transform; the cutout crossfades, both holes living in one mask so the page never dims
 * twice. Clicks pass through: what is outside the target is inert, not covered.
 */
export function Spotlight({
  box,
  hidden,
  scrim = true,
}: {
  box: Box | null;
  hidden: boolean;
  /** False draws the ring only: the lesson's Show me leaves the page lit. */
  scrim?: boolean;
}) {
  const [cuts, setCuts] = useState<Cut[]>([]);
  const seq = useRef(0);
  const last = useRef<Box | null>(null);
  useEffect(() => {
    if (!box) return;
    const prev = last.current;
    last.current = box;
    // The same target scrolled or resized: move the hole, no crossfade.
    const moved =
      prev && Math.abs(prev.width - box.width) < 1 && Math.abs(prev.height - box.height) < 1;
    if (moved) {
      setCuts((c) => c.map((x, i) => (i === c.length - 1 ? { ...x, box } : x)));
      return;
    }
    const key = ++seq.current;
    setCuts((c) => [...c.slice(-1), { key, box }]);
    const t = setTimeout(() => setCuts((c) => c.filter((x) => x.key === key)), 220);
    return () => clearTimeout(t);
  }, [box]);
  if (!box) return null;
  const ring = grow(box);
  const current = cuts.at(-1)?.key;
  return createPortal(
    <div
      className="wl-tour-layer"
      data-hidden={hidden || undefined}
      aria-hidden
      // The ring alone goes to the top layer, so it shows over an open dialog.
      popover={scrim ? undefined : 'manual'}
      ref={scrim ? undefined : openPopover}
    >
      {scrim ? (
        <svg className="wl-tour-scrim" width="100%" height="100%" aria-hidden="true">
          <defs>
            <mask id="wl-tour-mask">
              <rect width="100%" height="100%" fill="white" />
              {cuts.map(({ key, box: b }) => {
                const g = grow(b);
                return (
                  <rect
                    key={key}
                    className={key === current ? 'wl-tour-cut-in' : 'wl-tour-cut-out'}
                    x={g.left}
                    y={g.top}
                    width={g.width}
                    height={g.height}
                    rx={g.radius}
                    fill="black"
                  />
                );
              })}
            </mask>
          </defs>
          <rect width="100%" height="100%" mask="url(#wl-tour-mask)" className="wl-tour-shade" />
        </svg>
      ) : null}
      <div
        className="wl-tour-ring"
        style={{
          width: ring.width,
          height: ring.height,
          borderRadius: ring.radius,
          transform: `translate(${ring.left}px, ${ring.top}px)`,
        }}
      />
    </div>,
    document.body,
  );
}
