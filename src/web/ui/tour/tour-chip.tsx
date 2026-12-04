import { Compass } from 'lucide-react';
import { useEffect, useState } from 'react';
import { TOUR_INDEX } from '../../../generated/tour-index.ts';
import { personKey } from '../../lib/person.ts';
import { useTours } from './tour-host.tsx';
import './tours-button.css';

/**
 * A page header's offer of its tour: `Tour · 4 steps`, or `Tour · Updated` when the tour changed
 * since the person took it. Its ring pulses once, the first time the person sees it.
 */
export function TourChip({ tourId }: { tourId: string }) {
  const tours = useTours();
  const entry = TOUR_INDEX.find((t) => t.id === tourId);
  const [pulse, setPulse] = useState(false);
  useEffect(() => {
    const key = personKey(`wl-tour-chip:${tourId}`);
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch {
      // Storage blocked: no pulse rather than one on every visit.
      return;
    }
    setPulse(true);
  }, [tourId]);
  if (!tours || !entry || tours.active) return null;
  const row = tours.progress[tourId];
  const updated = Boolean(row && row.status !== 'started' && row.version < entry.version);
  // The same resume rule as the Tours menu: an early end resumes too.
  const resume = row && row.status !== 'done' && row.step > 0 ? row.step : 0;
  return (
    <button
      type="button"
      data-pulse={pulse || undefined}
      onClick={() => tours.start(tourId, resume)}
      className="wl-tour-chip inline-flex h-7 items-center gap-1.5 rounded-full border border-border-strong px-2.5 text-xs font-medium text-fg-muted wl-colors hover:bg-state-hover-tint hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:h-11"
    >
      <Compass aria-hidden className="size-3.5" />
      Tour · {updated ? 'Updated' : `${entry.steps} steps`}
    </button>
  );
}
