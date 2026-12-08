import { Link } from '@tanstack/react-router';
import { Check, ChevronRight, Compass } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { LessonProgress } from '../../../shared/contracts/tours.ts';
import {
  chipName,
  minutesOf,
  progressOf,
  REHEARSAL_CHIP,
} from '../../../shared/copy/rehearsal-surfaces.ts';
import type { LessonMeta } from '../../../shared/tours/lesson-types.ts';
import { cn } from '../../lib/cn.ts';
import { useAdminScope } from '../../lib/org-filter.tsx';
import { personKey } from '../../lib/person.ts';
import { Popover, PopoverContent, PopoverTrigger } from '../popover.tsx';
import { useTours } from '../tour/tour-host.tsx';
import { doneIn, REHEARSAL_ON } from './catalog.ts';
import { usePageLessons } from './use-page-lessons.ts';
import './rehearsal.css';

const ROW =
  'flex min-h-9 w-full items-center gap-2.5 rounded-sm px-2 text-left text-sm text-fg wl-colors hover:bg-state-hover-tint hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus pointer-coarse:min-h-11';

/** True once, the first time this person sees the chip; the mark is kept per person. */
export function useFirstSight(enabled: boolean): boolean {
  const [first, setFirst] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const key = personKey('wl-rehearsal-chip');
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch {
      // Storage blocked: no pulse rather than one on every visit.
      return;
    }
    setFirst(true);
  }, [enabled]);
  return first;
}

export interface ChipViewProps {
  lessons: readonly LessonMeta[];
  progress: Readonly<Record<string, LessonProgress>>;
  pulse?: boolean;
  /** The Rehearsal page's link, or null where there is none. */
  all: { orgId: string } | { platform: true } | null;
  onStart: (lessonId: string) => void;
}

/** The page header's chip: how many lessons teach this page; the popover lists them. */
export function RehearsalChipView({ lessons, progress, pulse, all, onStart }: ChipViewProps) {
  const [open, setOpen] = useState(false);
  if (lessons.length === 0) return null;
  const done = lessons.filter((l) => doneIn(l, progress[l.id])).length;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-rehearsal
          aria-label={chipName(lessons.length)}
          data-pulse={pulse || undefined}
          className="rh-chip inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-accent/50 bg-accent-subtle px-2.5 text-xs font-medium text-accent-fg wl-colors hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:h-11"
        >
          <Compass aria-hidden className="size-3.5" />
          {REHEARSAL_CHIP.label}
          <span className="tabular-nums">{lessons.length}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent data-rehearsal align="end" className="w-80 p-1">
        <div className="flex items-baseline justify-between px-2 pt-2 pb-1">
          <h3 className="m-0 text-xs font-semibold tracking-wide text-fg-muted uppercase">
            {REHEARSAL_CHIP.lessonsHeading}
          </h3>
          <span className="text-xs text-fg-muted tabular-nums">
            {progressOf(done, lessons.length)}
          </span>
        </div>
        <ul className="m-0 list-none p-0">
          {lessons.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                className={cn(ROW, 'cursor-pointer')}
                onClick={() => {
                  setOpen(false);
                  onStart(l.id);
                }}
              >
                <span className="min-w-0 flex-1 truncate">{l.title}</span>
                <span className="text-xs text-fg-muted tabular-nums">{minutesOf(l.minutes)}</span>
                {doneIn(l, progress[l.id]) ? (
                  <Check aria-label="Done" className="size-4 text-accent-fg" />
                ) : null}
              </button>
            </li>
          ))}
        </ul>
        {all ? (
          <div className="mt-1 border-t border-border pt-1">
            {'orgId' in all ? (
              <Link
                to="/admin/o/$orgId/rehearsal"
                params={{ orgId: all.orgId }}
                onClick={() => setOpen(false)}
                className={ROW}
              >
                <span className="flex-1">{REHEARSAL_CHIP.all}</span>
                <ChevronRight aria-hidden className="size-4" />
              </Link>
            ) : (
              <Link to="/admin/platform/rehearsal" onClick={() => setOpen(false)} className={ROW}>
                <span className="flex-1">{REHEARSAL_CHIP.all}</span>
                <ChevronRight aria-hidden className="size-4" />
              </Link>
            )}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function Connected() {
  const tours = useTours();
  const scope = useAdminScope();
  const { here } = usePageLessons();
  const pulse = useFirstSight(here.length > 0);
  if (!tours) return null;
  const all =
    scope?.kind === 'org'
      ? { orgId: scope.orgId }
      : scope?.kind === 'platform'
        ? { platform: true as const }
        : null;
  return (
    <RehearsalChipView
      lessons={here}
      progress={tours.lessons}
      pulse={pulse}
      all={all}
      onStart={(id) => tours.startLesson(id)}
    />
  );
}

/**
 * The lessons that teach the page, in its header (PageHeader renders it; pages add nothing). Shows
 * nothing outside the tour host, where Rehearsal is off, or on a page no lesson teaches.
 */
export function RehearsalChip() {
  const tours = useTours();
  if (!REHEARSAL_ON || !tours) return null;
  return <Connected />;
}
