import { Compass } from 'lucide-react';
import type { LessonContext } from '../../../shared/contracts/tours.ts';
import { REHEARSAL_COPY } from '../../../shared/copy/rehearsal.ts';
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
  /** Whether this person can run the lesson here. */
  canStart: (lessonId: string) => boolean;
  /** The running lesson's id, or null. */
  active: DockState['active'];
  /** Where the running lesson is: step n of m, and its title. */
  step: DockState['step'];
}

const none = () => undefined;
const no = () => false;

/** What a page reads of Rehearsal: start a lesson, which one runs, and its step. */
export function useLessonDock(): LessonDock {
  const tours = useTours();
  const { active, step } = useDockState();
  return { start: tours?.startLesson ?? none, active, step, canStart: tours?.canStartLesson ?? no };
}

/** The button a page shows for its own lesson; the page passes the ids the lesson needs as `context`. */
export function LessonButton({
  lessonId,
  context,
}: {
  lessonId: string;
  context?: LessonContext | null;
}) {
  const { start, active, canStart } = useLessonDock();
  if (!REHEARSAL_ON || !canStart(lessonId)) return null;
  return (
    <Button
      variant="secondary"
      size="sm"
      iconStart={<Compass aria-hidden />}
      disabled={active === lessonId}
      onClick={() => start(lessonId, { context })}
    >
      {REHEARSAL_COPY.lessonButton}
    </Button>
  );
}
