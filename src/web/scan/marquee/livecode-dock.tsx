import { useLayoutEffect, useRef } from 'react';
import { LiveCodeCueView } from '../ui/livecode-cue-view.tsx';
import './livecode-dock.css';

const WORDS = '.hl, .vw, .gw';
const HIDDEN = '.cstage-brand, .mq-lcdock, [data-testid="mq-seat"]';

/** The pill's left edge in the dock, or null where the words are not on screen. */
function pillLeft(dock: HTMLElement): number | null {
  const layer = dock.closest<HTMLElement>('.layer');
  const pill = dock.querySelector<HTMLElement>('.lcr');
  if (!layer || !pill) return null;
  const head = [...layer.querySelectorAll<HTMLElement>(WORDS)].find(
    (e) => !e.closest(HIDDEN) && e.getClientRects().length > 0,
  );
  if (!head) return null;
  const box = dock.getBoundingClientRect();
  const mark = pill.querySelector<HTMLElement>('.lcr-mark');
  const text = pill.querySelector<HTMLElement>('.lcr-words');
  // The open width, so the axis holds while the pill unfolds.
  const width = 6 + (mark?.offsetWidth ?? 0) + (text?.scrollWidth ?? 0);
  const align = getComputedStyle(head).textAlign;
  const rows = [...layer.querySelectorAll<HTMLElement>('.hl, .vw, .gw, .ln')].filter(
    (e) => !e.closest(HIDDEN) && e.getClientRects().length > 0,
  );
  let left = 1e9;
  let right = -1e9;
  for (const row of rows) {
    const range = document.createRange();
    range.selectNodeContents(row);
    for (const q of range.getClientRects()) {
      if (q.width < 2) continue;
      left = Math.min(left, q.left);
      right = Math.max(right, q.right);
    }
  }
  if (left > right) return null;
  // Start-aligned words carry their icon on the start edge, so it counts.
  const icon = [
    ...(head.closest('.st, .bdy, .cstage-copy')?.querySelectorAll<HTMLElement>('.gl') ?? []),
  ].find((e) => !e.closest(HIDDEN) && e.getClientRects().length > 0);
  const iconBox = icon ? icon.getBoundingClientRect() : null;
  let x: number;
  if (align === 'center') x = (left + right) / 2 - width / 2;
  else if (align === 'right' || align === 'end') x = right - width;
  else x = Math.min(head.getBoundingClientRect().left, iconBox?.left ?? 1e9);
  return Math.round(Math.max(0, Math.min(x - box.left, box.width - width)));
}

/**
 * The LiveCode pill on a verified entry: the scanner's own pill (round animated mark, unfolds to the
 * wordmark and status), docked along the bottom of the layer, or as the last row inside Frame's sheet (`inline`).
 * It sits on the words' axis (centred under centred words, on the start edge under start-aligned ones),
 * moved only as far as the Buddy lane needs. The customer view says only whether LiveCode verified, so
 * verified is the one status drawn; `admit` is true beside the admit check. The verdict never waits for it.
 */
export function LiveCodeDock({ inline = false, admit }: { inline?: boolean; admit: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dock = ref.current;
    const layer = dock?.closest('.layer');
    if (!dock || !layer) return;
    const place = () => {
      // Measured unplaced: a margin would squeeze the pill and understate its open width.
      dock.removeAttribute('data-placed');
      const x = pillLeft(dock);
      if (x === null) dock.removeAttribute('data-placed');
      else {
        dock.style.setProperty('--mq-pill-left', `${x}px`);
        dock.setAttribute('data-placed', '');
      }
    };
    place();
    const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
    watch?.observe(layer);
    layer.addEventListener('animationend', place);
    void document.fonts?.ready.then(place);
    return () => {
      watch?.disconnect();
      layer.removeEventListener('animationend', place);
    };
  }, []);
  return (
    <div
      ref={ref}
      className="mq-lcdock"
      data-inline={inline ? '' : undefined}
      data-testid="marquee-livecode"
    >
      <LiveCodeCueView status="verified" admit={admit} />
    </div>
  );
}
