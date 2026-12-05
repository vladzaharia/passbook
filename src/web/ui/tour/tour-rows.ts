import { Compass } from 'lucide-react';
import { TOUR_INDEX } from '../../../generated/tour-index.ts';
import { ORG_NAV } from '../../lib/nav.ts';
import type { ToursApi } from './tour-host.tsx';

/** The tours a person can take here, and how far they got. */
export function tourRows(progress: ToursApi['progress']) {
  return TOUR_INDEX.filter((t) => t.scope === 'org').map((t) => {
    const row = progress[t.id];
    const done = row?.status === 'done' && row.version >= t.version;
    // An early end (Esc, close) is saved as dismissed with its step; it still resumes.
    const started = row && row.status !== 'done' && row.step > 0 ? row.step : null;
    const icon = ORG_NAV.flat().find((s) => s.section === t.where)?.icon ?? Compass;
    return { ...t, done, started, icon };
  });
}
