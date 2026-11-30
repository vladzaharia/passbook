import { lazy, type ReactNode, Suspense } from 'react';
import { Buddy } from './art/buddy.tsx';
import { Button } from './button.tsx';

// Lazy for the scan bundle, which must not carry the spark motion; the admin bundle already has it.
const Sparks = lazy(() => import('./sparks.tsx').then((m) => ({ default: m.Sparks })));

/**
 * The end of a flow: a buddy hops with a spark burst, `{Thing} {past verb}`, a line only for a
 * consequence, `children` (a report, a link), and Done. `ring` is a timed-return countdown beside
 * Done. A dialog that already shows the title in its header passes `showTitle={false}`. A run that
 * failed or was undone passes `mood="sad"`, which seats the sorry scene and drops the sparks.
 */
export function DoneView({
  title,
  line,
  children,
  onDone,
  ring,
  showTitle = true,
  titleIcon,
  mood = 'happy',
  scene = mood === 'sad' ? 'sorry' : 'cheer',
  sparks = mood !== 'sad',
  buddy = true,
}: {
  title: string;
  line?: ReactNode;
  children?: ReactNode;
  onDone?: () => void;
  ring?: ReactNode;
  showTitle?: boolean;
  /** A mark before the title (the run's check). */
  titleIcon?: ReactNode;
  mood?: 'happy' | 'sad';
  scene?: 'cheer' | 'sorry' | 'peek';
  sparks?: boolean;
  /** False when another buddy is on screen (an undo's progress bar carries one). */
  buddy?: boolean;
}) {
  return (
    <div
      className={`flex flex-col items-center gap-3 text-center ${buddy ? 'pt-12' : ''}`}
      data-done-view
    >
      {buddy ? (
        <div className="relative h-0 w-full">
          <Buddy mood={mood} scene={scene} size="sm" />
          {sparks ? (
            <Suspense fallback={null}>
              <Sparks when size="lg" at="buddy" delay={440} />
            </Suspense>
          ) : null}
        </div>
      ) : null}
      {showTitle ? (
        <h2 className="flex items-center gap-2 text-lg font-semibold text-fg">
          {titleIcon}
          {title}
        </h2>
      ) : null}
      {line ? <p className="text-sm text-fg-muted">{line}</p> : null}
      {children ? <div className="w-full text-left">{children}</div> : null}
      {onDone || ring ? (
        <div className="mt-2 flex items-center gap-3 max-sm:w-full max-sm:[&>button]:flex-1">
          {ring}
          {onDone ? <Button onClick={onDone}>Done</Button> : null}
        </div>
      ) : null}
    </div>
  );
}
