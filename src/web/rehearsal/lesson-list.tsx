import { Check } from 'lucide-react';
import { minutesOf, REHEARSAL_PAGE } from '../../shared/copy/rehearsal-surfaces.ts';
import type { LessonMeta } from '../../shared/tours/lesson-types.ts';
import { Badge } from '../ui/badge.tsx';
import { Button } from '../ui/button.tsx';
import { Card } from '../ui/card.tsx';
import { byArea } from './access.ts';

/** Lessons by area: title, time, a Done mark and Again, or the row itself to start. */
export function LessonList({
  lessons,
  doneIds,
  startedIds,
  onStart,
}: {
  lessons: readonly LessonMeta[];
  doneIds: ReadonlySet<string>;
  startedIds: ReadonlySet<string>;
  onStart: (lessonId: string, resume: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {byArea(lessons).map((g) => (
        <section key={g.area} aria-label={g.area} className="flex flex-col gap-1.5">
          <h3 className="m-0 text-xs font-semibold tracking-wide text-fg-muted uppercase">
            {g.area}
          </h3>
          <Card>
            <ul className="m-0 list-none divide-y divide-border p-0">
              {g.lessons.map((l) => {
                const done = doneIds.has(l.id);
                return (
                  <li key={l.id} className="flex min-h-11 items-center gap-3 px-3">
                    <button
                      type="button"
                      onClick={() => onStart(l.id, startedIds.has(l.id))}
                      className="min-h-11 min-w-0 flex-1 cursor-pointer truncate text-left text-sm text-fg wl-colors hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
                    >
                      {l.title}
                    </button>
                    <span className="text-xs text-fg-muted tabular-nums">
                      {minutesOf(l.minutes)}
                    </span>
                    {done ? (
                      <>
                        <Badge tone="accent">
                          <Check aria-hidden />
                          {REHEARSAL_PAGE.done}
                        </Badge>
                        <Button variant="ghost" size="sm" onClick={() => onStart(l.id, false)}>
                          {REHEARSAL_PAGE.again}
                        </Button>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Card>
        </section>
      ))}
    </div>
  );
}
