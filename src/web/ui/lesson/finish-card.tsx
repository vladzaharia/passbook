import { REHEARSAL_COPY as C, nextLesson } from '../../../shared/copy/rehearsal.ts';
import { Button } from '../button.tsx';
import type { LessonActions, LessonView } from './store.ts';

/** The end of a lesson: what was made, Keep or Discard, and the next lesson when there is one. */
export function FinishCard({ view, actions }: { view: LessonView; actions: LessonActions }) {
  const { made, upNext } = view;
  return (
    <div className="rh-step flex flex-col gap-3 px-4 py-3">
      <h3 aria-live="polite" className="m-0 text-sm font-semibold text-fg-strong">
        {C.finished}
      </h3>
      {made.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-fg-muted">{C.made}</span>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {made.map((m) => (
              <li key={m.id} className="flex min-w-0 items-baseline gap-2 text-sm">
                <span className="shrink-0 text-xs text-fg-muted">{m.kind}</span>
                <span className="min-w-0 truncate text-fg">{m.label}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" data-lesson-focus="keep" onClick={actions.keep}>
          {C.keep}
        </Button>
        <Button size="sm" variant="outline" data-lesson-focus="discard" onClick={actions.discard}>
          {C.discard}
        </Button>
      </div>
      {upNext ? (
        <Button
          size="sm"
          variant="link"
          className="self-start"
          data-lesson-focus="startNext"
          onClick={actions.startNext}
        >
          {nextLesson(upNext.title)}
        </Button>
      ) : null}
    </div>
  );
}
