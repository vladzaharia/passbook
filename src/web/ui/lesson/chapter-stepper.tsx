import { Fragment } from 'react';
import {
  CHAPTER_STATE,
  chapterOf,
  chaptersDone,
  REHEARSAL_COPY,
} from '../../../shared/copy/rehearsal.ts';
import { cn } from '../../lib/cn.ts';
import { StepMarker } from '../step-marker.tsx';
import type { LessonChapterView } from './store.ts';

/** The lesson's chapters as one connected row of step markers, the current chapter named below. */
export function ChapterStepper({ chapters }: { chapters: readonly LessonChapterView[] }) {
  const at = chapters.findIndex((c) => c.state === 'current');
  const current = chapters[at];
  if (chapters.length === 0) return null;
  const done = chapters.filter((c) => c.state === 'done').length;
  return (
    <div className="flex flex-col gap-1.5 px-4 pt-3">
      {current && chapters.length === 1 ? null : (
        <ol aria-label={REHEARSAL_COPY.chapters} className="m-0 flex list-none items-center p-0">
          {chapters.map((c, i) => (
            <Fragment key={c.id}>
              {i > 0 ? (
                <li
                  aria-hidden
                  className={cn(
                    'h-0.5 min-w-2 flex-1 rounded-full wl-colors',
                    chapters[i - 1]?.state === 'done' ? 'bg-accent' : 'bg-border-strong',
                  )}
                />
              ) : null}
              <li aria-current={c.state === 'current' ? 'step' : undefined} className="flex">
                <StepMarker state={c.state} n={i + 1} size="sm" />
                <span className="sr-only">
                  {c.title}, {CHAPTER_STATE[c.state]}
                </span>
              </li>
            </Fragment>
          ))}
        </ol>
      )}
      <p className="m-0 flex items-baseline gap-2 text-xs text-fg-muted tabular-nums">
        {current ? (
          <>
            <span>{chapterOf(at + 1, chapters.length)}</span>
            <span className="min-w-0 truncate font-medium text-fg">{current.title}</span>
          </>
        ) : (
          <span>{chaptersDone(done, chapters.filter((c) => c.state !== 'skipped').length)}</span>
        )}
      </p>
    </div>
  );
}
