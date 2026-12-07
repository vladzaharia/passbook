import { useState } from 'react';
import type { LessonProgress } from '../../../../shared/contracts/tours.ts';
import {
  minutesOf,
  REHEARSAL_WELCOME,
  startPath,
} from '../../../../shared/copy/rehearsal-surfaces.ts';
import type { LessonMeta } from '../../../../shared/tours/lesson-types.ts';
import { PATHS } from '../../../../shared/tours/paths.ts';
import { type PathState, pathState, type Viewer, visiblePaths } from '../../../rehearsal/access.ts';
import { pathIcon } from '../../../rehearsal/path-icon.ts';
import { Buddy } from '../../art/buddy.tsx';
import { Button } from '../../button.tsx';
import { Dialog, DialogContent } from '../../dialog.tsx';
import { OptionTile } from '../../option-tile.tsx';

export interface WelcomeViewProps {
  lessons: readonly LessonMeta[];
  progress: Readonly<Record<string, LessonProgress>>;
  viewer: Viewer;
  /** Starts the path's first lesson; the lesson's own progress row records the choice. */
  onPick: (lessonId: string) => void;
  /** Closing the dialog. */
  onLater: () => void;
  /** Just look around: the console tour alone. */
  onLook: () => void;
}

/** What are you here to do: a tile per path this person can take, filtered by access, plan and sandbox. */
export function WelcomeView({
  lessons,
  progress,
  viewer,
  onPick,
  onLater,
  onLook,
}: WelcomeViewProps) {
  const states: PathState[] = visiblePaths(PATHS, viewer)
    .map((p) => pathState(p, lessons, progress))
    .filter((s) => s.next !== null);
  const [choice, setChoice] = useState<string | null>(null);
  const chosen = states.find((s) => s.path.id === choice) ?? null;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onLater())}>
      <DialogContent
        data-tour-own
        data-rehearsal
        size="lg"
        title={REHEARSAL_WELCOME.title}
        crest={
          <div className="hidden sm:contents">
            <Buddy size="lg" scene="wave" />
          </div>
        }
        footer={
          <>
            <Button variant="ghost" className="mr-auto" onClick={onLook}>
              {REHEARSAL_WELCOME.lookAround}
              <span className="text-fg-muted tabular-nums">{REHEARSAL_WELCOME.lookAroundTime}</span>
            </Button>
            <Button disabled={!chosen?.next} onClick={() => chosen?.next && onPick(chosen.next.id)}>
              {chosen ? startPath(chosen.path.title) : REHEARSAL_WELCOME.start}
            </Button>
          </>
        }
      >
        {states.length > 0 ? (
          <div
            role="radiogroup"
            aria-label={REHEARSAL_WELCOME.title}
            className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
          >
            {states.map((s) => (
              <OptionTile
                key={s.path.id}
                name="rehearsal-path"
                value={s.path.id}
                label={s.path.title}
                description={minutesOf(s.minutes)}
                icon={pathIcon(s.path.art)}
                checked={choice === s.path.id}
                onSelect={setChoice}
                onCommit={() => s.next && onPick(s.next.id)}
              />
            ))}
          </div>
        ) : (
          <p className="m-0 text-sm text-fg-muted">{REHEARSAL_WELCOME.noPaths}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
