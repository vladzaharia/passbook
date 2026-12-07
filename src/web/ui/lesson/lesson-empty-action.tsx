import { Compass } from 'lucide-react';
import { LESSON_META } from '../../../generated/tour-index.ts';
import { lessonRehearse } from '../../../shared/copy/rehearsal-surfaces.ts';
import { Button } from '../button.tsx';
import { REHEARSAL_ON } from './catalog.ts';
import { useLessonDock } from './lesson-button.tsx';

/**
 * An empty state's second action: rehearse the lesson that makes the first item. A page puts it in
 * `EmptyState.action` beside the create button; it renders nothing where the lesson is missing.
 */
export function LessonEmptyAction({ lessonId }: { lessonId: string }) {
  const { start, active } = useLessonDock();
  const lesson = LESSON_META.find((l) => l.id === lessonId);
  if (!REHEARSAL_ON || !lesson) return null;
  return (
    <Button
      variant="outline"
      iconStart={<Compass aria-hidden />}
      disabled={active === lessonId}
      onClick={() => start(lessonId)}
    >
      {lessonRehearse(lesson.title)}
    </Button>
  );
}
