import { Check, Compass, RotateCcw } from 'lucide-react';
import { TOUR_INDEX } from '../../../../generated/tour-index.ts';
import { cn } from '../../../lib/cn.ts';
import { ORG_NAV } from '../../../lib/nav.ts';
import { ProgressBar } from '../../progress-bar.tsx';
import type { ToursApi } from '../tour-host.tsx';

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

const ROW =
  'flex min-h-9 w-full items-center gap-2.5 rounded-sm px-2 text-left text-sm text-fg wl-colors hover:bg-state-hover-tint hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus pointer-coarse:min-h-11';

/** The Tours popover's body: progress, one row per tour, and the welcome again. */
export function ToursMenu({ tours, onPick }: { tours: ToursApi; onPick: () => void }) {
  const rows = tourRows(tours.progress);
  const done = rows.filter((r) => r.done).length;
  return (
    <div className="flex flex-col">
      <div className="flex items-baseline justify-between px-2 pt-1">
        <h2 className="m-0 text-sm font-semibold text-fg-strong">Tours</h2>
        <span className="text-xs text-fg-muted tabular-nums">
          {done} of {rows.length} done
        </span>
      </div>
      <div className="px-2 pt-2 pb-2">
        <ProgressBar label="Tours done" value={done} max={rows.length} />
      </div>
      <ul className="m-0 list-none p-0">
        {rows.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              className={ROW}
              onClick={() => {
                onPick();
                tours.start(r.id, r.started ?? 0);
              }}
            >
              <r.icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
              <span className="min-w-0 flex-1 truncate">{r.title}</span>
              {r.started !== null ? (
                <span className="text-xs font-medium text-accent-fg tabular-nums">
                  Continue · {r.started + 1} of {r.steps}
                </span>
              ) : (
                <span className={cn('text-xs text-fg-muted tabular-nums')}>{r.steps} steps</span>
              )}
              {r.done ? <Check aria-label="Done" className="size-4 text-accent-fg" /> : null}
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-1 border-t border-border pt-1">
        <button
          type="button"
          className={cn(ROW, 'text-fg-muted')}
          onClick={() => {
            onPick();
            tours.openWelcome();
          }}
        >
          <RotateCcw aria-hidden className="size-4 shrink-0" />
          Replay welcome
        </button>
      </div>
    </div>
  );
}
