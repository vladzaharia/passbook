import { Check } from 'lucide-react';
import {
  minutesLeft,
  minutesOf,
  progressOf,
  REHEARSAL_PAGE,
} from '../../shared/copy/rehearsal-surfaces.ts';
import { cn } from '../lib/cn.ts';
import { Button } from '../ui/button.tsx';
import { Card, CardBody } from '../ui/card.tsx';
import { ProgressBar } from '../ui/progress-bar.tsx';
import { StepMarker } from '../ui/step-marker.tsx';
import type { PathState } from './access.ts';
import { pathIcon } from './path-icon.ts';

export interface PathActions {
  onStart: (lessonId: string, resume: boolean) => void;
  doneIds: ReadonlySet<string>;
  startedIds: ReadonlySet<string>;
}

/** The path the person is on: its steps with times, what they end with, and Continue. */
export function CurrentPath({ state, act }: { state: PathState; act: PathActions }) {
  const { path, next } = state;
  const Icon = pathIcon(path.art);
  return (
    <Card data-rehearsal data-testid="current-path">
      <CardBody className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <span
            aria-hidden
            className="grid size-10 shrink-0 place-items-center rounded-md bg-accent-subtle text-accent-fg"
          >
            <Icon className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="m-0 text-base font-semibold text-fg-strong">{path.title}</h2>
            <p className="m-0 text-sm text-fg-muted tabular-nums">
              {progressOf(state.done, state.total)} {REHEARSAL_PAGE.done.toLowerCase()}
              {' · '}
              {state.minutesLeft > 0 ? minutesLeft(state.minutesLeft) : minutesOf(state.minutes)}
            </p>
          </div>
          {next ? (
            <Button
              className="max-sm:w-full"
              onClick={() => act.onStart(next.id, act.startedIds.has(next.id))}
            >
              {state.started ? REHEARSAL_PAGE.continue : REHEARSAL_PAGE.start}
            </Button>
          ) : null}
        </div>
        <ol className="m-0 flex list-none flex-col gap-1 p-0 sm:flex-row sm:gap-2">
          {state.lessons.map((l, i) => {
            const done = act.doneIds.has(l.id);
            return (
              <li key={l.id} className="min-w-0 sm:flex-1">
                <button
                  type="button"
                  onClick={() => act.onStart(l.id, act.startedIds.has(l.id))}
                  className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-md px-2 text-left text-sm text-fg wl-colors hover:bg-state-hover-tint hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
                >
                  <StepMarker
                    state={done ? 'done' : l.id === next?.id ? 'current' : 'todo'}
                    n={i + 1}
                    size="md"
                  />
                  <span className="line-clamp-2 min-w-0 flex-1" title={l.title}>
                    {l.title}
                  </span>
                  <span className="text-xs text-fg-muted tabular-nums">{minutesOf(l.minutes)}</span>
                </button>
              </li>
            );
          })}
        </ol>
        <p className="m-0 text-sm text-fg-muted">{path.outcome}</p>
      </CardBody>
    </Card>
  );
}

/** One tile per path the person can take. */
export function PathTiles({
  states,
  currentId,
  onPick,
}: {
  states: readonly PathState[];
  currentId: string | undefined;
  onPick: (state: PathState) => void;
}) {
  return (
    <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 xl:grid-cols-3">
      {states.map((s) => {
        const Icon = pathIcon(s.path.art);
        const complete = s.total > 0 && s.done === s.total;
        return (
          <li key={s.path.id}>
            <button
              type="button"
              data-rehearsal
              aria-current={s.path.id === currentId ? 'true' : undefined}
              onClick={() => onPick(s)}
              className={cn(
                'flex h-full w-full cursor-pointer flex-col gap-3 rounded-lg border bg-surface-raised p-3 text-left wl-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                s.path.id === currentId ? 'border-accent' : 'border-border',
              )}
            >
              <span className="flex items-center gap-2.5">
                <span
                  aria-hidden
                  className="grid size-9 shrink-0 place-items-center rounded-md bg-accent-subtle text-accent-fg"
                >
                  <Icon className="size-5" />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg-strong">
                  {s.path.title}
                </span>
                {complete ? (
                  <Check aria-label={REHEARSAL_PAGE.done} className="size-4 text-accent-fg" />
                ) : null}
              </span>
              <span className="flex items-center gap-3 text-xs text-fg-muted tabular-nums">
                <span>{minutesOf(s.minutes)}</span>
                <span>{progressOf(s.done, s.total)}</span>
              </span>
              <ProgressBar label={s.path.title} value={s.done} max={Math.max(s.total, 1)} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
