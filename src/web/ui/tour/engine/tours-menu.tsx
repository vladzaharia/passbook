import { useRouterState } from '@tanstack/react-router';
import { Check, Play, RotateCcw } from 'lucide-react';
import { useMemo } from 'react';
import { REHEARSAL_COPY } from '../../../../shared/copy/rehearsal.ts';
import type { LessonMeta } from '../../../../shared/tours/lesson-types.ts';
import { cn } from '../../../lib/cn.ts';
import { useAdminScope, useOrgScope } from '../../../lib/org-filter.tsx';
import { availableLessons, continueLesson, doneIn, lessonsOnPage } from '../../lesson/catalog.ts';
import { ProgressBar } from '../../progress-bar.tsx';
import type { ToursApi } from '../tour-host.tsx';
import { tourRows } from '../tour-rows.ts';

const ROW =
  'flex min-h-9 w-full items-center gap-2.5 rounded-sm px-2 text-left text-sm text-fg wl-colors hover:bg-state-hover-tint hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus pointer-coarse:min-h-11';

function Heading({ children }: { children: string }) {
  return (
    <h3 className="m-0 px-2 pt-2 pb-1 text-xs font-semibold tracking-wide text-fg-muted uppercase">
      {children}
    </h3>
  );
}

function LessonRow({
  lesson,
  tours,
  onPick,
}: {
  lesson: LessonMeta;
  tours: ToursApi;
  onPick: () => void;
}) {
  const done = doneIn(lesson, tours.lessons[lesson.id]);
  return (
    <li>
      <button
        type="button"
        className={ROW}
        onClick={() => {
          onPick();
          tours.startLesson(lesson.id);
        }}
      >
        <span className="min-w-0 flex-1 truncate">{lesson.title}</span>
        <span className="text-xs text-fg-muted tabular-nums">{lesson.minutes} min</span>
        {done ? <Check aria-label="Done" className="size-4 text-accent-fg" /> : null}
      </button>
    </li>
  );
}

/** The Rehearsal popover's body: Continue, This page, All lessons, then the tours. */
export function ToursMenu({ tours, onPick }: { tours: ToursApi; onPick: () => void }) {
  const scope = useAdminScope();
  const { membership } = useOrgScope();
  const routeId = useRouterState({ select: (r) => r.matches.at(-1)?.routeId ?? '' });
  const kind = scope?.kind === 'org' ? 'org' : scope?.kind === 'platform' ? 'platform' : null;
  const caps = membership?.capabilities;
  const all = useMemo(
    () => (kind ? availableLessons({ kind, caps: caps ?? [] }, import.meta.env.DEV) : []),
    [kind, caps],
  );
  // A lesson that needs a device or record starts from its page button only.
  const listed = useMemo(() => all.filter((l) => !l.requiresContext?.length), [all]);
  const here = lessonsOnPage(listed, routeId);
  const resume = continueLesson(all, tours.lessons);
  const rows = tourRows(tours.progress);
  const toursDone = rows.filter((r) => r.done).length;
  return (
    <div className="flex max-h-[min(32rem,70dvh)] flex-col overflow-y-auto">
      {resume ? (
        <section aria-label="Continue">
          <Heading>{REHEARSAL_COPY.menuContinue}</Heading>
          <button
            type="button"
            className={ROW}
            onClick={() => {
              onPick();
              tours.startLesson(resume.lesson.id, { resume: true });
            }}
          >
            <Play aria-hidden className="size-4 shrink-0 text-accent-fg" />
            <span className="min-w-0 flex-1 truncate">{resume.lesson.title}</span>
          </button>
        </section>
      ) : null}
      {here.length > 0 ? (
        <section aria-label="This page">
          <Heading>{REHEARSAL_COPY.menuThisPage}</Heading>
          <ul className="m-0 list-none p-0">
            {here.map((l) => (
              <LessonRow key={l.id} lesson={l} tours={tours} onPick={onPick} />
            ))}
          </ul>
        </section>
      ) : null}
      {listed.length > 0 ? (
        <section aria-label="All lessons">
          <Heading>{REHEARSAL_COPY.menuAll}</Heading>
          <ul className="m-0 list-none p-0">
            {listed.map((l) => (
              <LessonRow key={l.id} lesson={l} tours={tours} onPick={onPick} />
            ))}
          </ul>
        </section>
      ) : null}
      <section
        aria-label="Tours"
        className={cn(listed.length > 0 && 'mt-1 border-t border-border')}
      >
        <div className="flex items-baseline justify-between px-2 pt-2">
          <h3 className="m-0 text-xs font-semibold tracking-wide text-fg-muted uppercase">
            {REHEARSAL_COPY.menuTours}
          </h3>
          <span className="text-xs text-fg-muted tabular-nums">
            {toursDone} of {rows.length} done
          </span>
        </div>
        <div className="px-2 pt-2 pb-2">
          <ProgressBar label="Tours done" value={toursDone} max={rows.length} />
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
                  <span className="text-xs text-fg-muted tabular-nums">{r.steps} steps</span>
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
      </section>
    </div>
  );
}
