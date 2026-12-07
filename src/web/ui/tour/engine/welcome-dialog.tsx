import { useViewer } from '../../../rehearsal/use-viewer.ts';
import { useLessonProgress } from '../../lesson/progress.ts';
import { usePageLessons } from '../../lesson/use-page-lessons.ts';
import { WelcomeView } from './welcome-view.tsx';

/** The first-run chooser, wired to the console: its lessons, its person, the lesson runtime. */
export function WelcomeDialog({
  onPick,
  onLater,
  onLook,
}: {
  onPick: (lessonId: string) => void;
  onLater: () => void;
  onLook: () => void;
}) {
  const viewer = useViewer();
  const { all } = usePageLessons();
  const { progress } = useLessonProgress();
  if (!viewer) return null;
  return (
    <WelcomeView
      lessons={all}
      progress={progress}
      viewer={viewer}
      onPick={onPick}
      onLater={onLater}
      onLook={onLook}
    />
  );
}
