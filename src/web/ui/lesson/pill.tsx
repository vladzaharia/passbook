import { ChevronUp } from 'lucide-react';
import { REHEARSAL_COPY as C, stepOf } from '../../../shared/copy/rehearsal.ts';
import type { LessonView } from './store.ts';

/** The collapsed panel: one button that names the lesson's place and expands it. */
export function LessonPill({ view, onExpand }: { view: LessonView; onExpand: () => void }) {
  const { step } = view;
  return (
    <button
      type="button"
      data-lesson-focus="collapse"
      aria-expanded={false}
      aria-label={`${C.expand}: ${view.title}`}
      onClick={onExpand}
      className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border border-accent bg-surface-overlay py-1.5 pr-3 pl-2 text-sm font-medium text-fg-strong shadow-elevation-2 wl-colors hover:bg-state-hover-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11"
    >
      <span
        aria-hidden
        className="size-3 shrink-0 rounded-full bg-accent shadow-[var(--wl-glow-accent)]"
      />
      <span className="tabular-nums">{step ? stepOf(step.n, step.of) : C.panel}</span>
      <ChevronUp aria-hidden className="size-4 text-fg-muted" />
    </button>
  );
}
