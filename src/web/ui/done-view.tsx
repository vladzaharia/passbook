import { lazy, type ReactNode, Suspense } from 'react';
import { Buddy } from './art/buddy.tsx';
import { Button } from './button.tsx';

// The spark burst's motion loads on first use, so scan and SSR bundles never carry it.
const Sparks = lazy(() => import('./sparks.tsx').then((m) => ({ default: m.Sparks })));

/**
 * The end of a flow: a happy buddy hops with a spark burst, `{Thing} {past verb}`, a line only for
 * a consequence, and Done. `ring` is a timed-return countdown beside Done. A dialog that already
 * shows the title in its header passes `showTitle={false}`.
 */
export function DoneView({
  title,
  line,
  onDone,
  ring,
  showTitle = true,
}: {
  title: string;
  line?: ReactNode;
  onDone?: () => void;
  ring?: ReactNode;
  showTitle?: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-3 pt-12 text-center" data-done-view="">
      <div className="relative h-0 w-full">
        <Buddy mood="happy" scene="cheer" size="sm" />
        <Suspense fallback={null}>
          <Sparks when size="lg" at="buddy" />
        </Suspense>
      </div>
      {showTitle ? <h2 className="text-lg font-semibold text-fg">{title}</h2> : null}
      {line ? <p className="text-sm text-fg-muted">{line}</p> : null}
      {onDone || ring ? (
        <div className="mt-2 flex items-center gap-3 max-sm:w-full max-sm:[&>button]:min-h-11 max-sm:[&>button]:flex-1">
          {ring}
          {onDone ? <Button onClick={onDone}>Done</Button> : null}
        </div>
      ) : null}
    </div>
  );
}
