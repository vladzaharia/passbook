import { Compass } from 'lucide-react';
import { LESSON_META } from '../../../generated/tour-index.ts';
import type { LessonContext } from '../../../shared/contracts/tours.ts';
import { Button } from '../button.tsx';
import { useTours } from '../tour/tour-host.tsx';
import { REHEARSAL_ON } from './catalog.ts';
import { type DockState, useDockState } from './dock-store.ts';

export interface LessonStartOptions {
  context?: LessonContext | null;
}

export interface LessonDock {
  /** Starts a lesson here; does nothing where Rehearsal is off or the lesson cannot run. */
  start: (lessonId: string, opts?: LessonStartOptions) => void;
  /** The running lesson's id, or null. */
  active: DockState['active'];
  /** Where the running lesson is: step n of m, and its title. */
  step: DockState['step'];
}

const none = () => undefined;

/** What a page reads of Rehearsal: start a lesson, which one runs, and its step. */
export function useLessonDock(): LessonDock {
  const tours = useTours();
  const { active, step } = useDockState();
  return { start: tours?.startLesson ?? none, active, step };
}

/** The button a page shows for its own lesson; the page passes the ids the lesson needs as `context`. */
export function LessonButton({
  lessonId,
  context,
}: {
  lessonId: string;
  context?: LessonContext | null;
}) {
  const { start, active } = useLessonDock();
  if (!REHEARSAL_ON || !LESSON_META.some((l) => l.id === lessonId)) return null;
  return (
    <Button
      variant="secondary"
      size="sm"
      iconStart={<Compass aria-hidden />}
      disabled={active === lessonId}
      onClick={() => start(lessonId, { context })}
    >
      Rehearse
    </Button>
  );
}
