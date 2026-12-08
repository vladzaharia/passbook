import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { BRAND as REHEARSAL } from '../../generated/brand-marks/rehearsal.ts';
import type { LessonProgress } from '../../shared/contracts/tours.ts';
import { REHEARSAL_PAGE } from '../../shared/copy/rehearsal-surfaces.ts';
import type { LessonMeta } from '../../shared/tours/lesson-types.ts';
import { PATHS } from '../../shared/tours/paths.ts';
import { useAdminScope } from '../lib/org-filter.tsx';
import { BrandLockup } from '../ui/brand-mark.tsx';
import { Button } from '../ui/button.tsx';
import { Input } from '../ui/input.tsx';
import { doneIn } from '../ui/lesson/catalog.ts';
import { useDiscardAllPractice, usePracticeItems } from '../ui/lesson/practice-query.ts';
import { usePageLessons } from '../ui/lesson/use-page-lessons.ts';
import { PageHeader } from '../ui/page-header.tsx';
import { Select } from '../ui/select.tsx';
import { SkeletonRows } from '../ui/skeleton.tsx';
import { StateView } from '../ui/state-view.tsx';
import { useTours } from '../ui/tour/tour-host.tsx';
import {
  filterLessons,
  isFiltered,
  type LessonFilter,
  NO_FILTER,
  needsOf,
  type PathState,
  pathState,
  type Viewer,
  visiblePaths,
} from './access.ts';
import { LessonList } from './lesson-list.tsx';
import { CurrentPath, PathTiles } from './path-cards.tsx';
import { PracticeBar } from './practice-bar.tsx';
import { useViewer } from './use-viewer.ts';

const ANY = 'any';
const CHIP =
  'inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-sm wl-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:h-11';

export interface RehearsalViewProps {
  lessons: readonly LessonMeta[];
  progress: Readonly<Record<string, LessonProgress>>;
  viewer: Viewer;
  practiceCount: number;
  onStart: (lessonId: string, resume: boolean) => void;
  onDiscard: () => Promise<number>;
}

/** The Rehearsal page: the path in progress, every path, then all lessons with filters. */
export function RehearsalView({
  lessons,
  progress,
  viewer,
  practiceCount,
  onStart,
  onDiscard,
}: RehearsalViewProps) {
  const [filter, setFilter] = useState<LessonFilter>(NO_FILTER);
  const [picked, setPicked] = useState<string | null>(null);
  const states = useMemo(
    () => visiblePaths(PATHS, viewer).map((p) => pathState(p, lessons, progress)),
    [viewer, lessons, progress],
  );
  const current: PathState | undefined =
    states.find((s) => s.path.id === picked) ??
    states.find((s) => s.started && s.next) ??
    states.find((s) => s.total > 0);
  const doneIds = useMemo(
    () => new Set(lessons.filter((l) => doneIn(l, progress[l.id])).map((l) => l.id)),
    [lessons, progress],
  );
  const startedIds = useMemo(
    () => new Set(lessons.filter((l) => progress[l.id]?.status === 'started').map((l) => l.id)),
    [lessons, progress],
  );
  const shown = filterLessons(lessons, progress, filter);
  const needs = needsOf(lessons);
  const act = { onStart, doneIds, startedIds };
  const set = (patch: Partial<LessonFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const chip = (on: boolean) =>
    on
      ? 'border-accent bg-accent-subtle text-accent-fg'
      : 'border-border text-fg hover:bg-state-hover-tint';

  return (
    <div data-rehearsal className="flex flex-col gap-6">
      <PageHeader
        title={REHEARSAL_PAGE.title}
        titleContent={<BrandLockup brand={REHEARSAL} size={24} />}
      />
      <PracticeBar count={practiceCount} onDiscard={onDiscard} />
      {current ? <CurrentPath state={current} act={act} /> : null}
      {states.length > 0 ? (
        <section aria-label={REHEARSAL_PAGE.paths} className="flex flex-col gap-3">
          <h2 className="m-0 text-sm font-semibold text-fg-strong">{REHEARSAL_PAGE.paths}</h2>
          <PathTiles
            states={states}
            currentId={current?.path.id}
            onPick={(s) => {
              setPicked(s.path.id);
              if (s.next) onStart(s.next.id, startedIds.has(s.next.id));
            }}
          />
        </section>
      ) : null}
      <section aria-label={REHEARSAL_PAGE.lessons} className="flex flex-col gap-3">
        <h2 className="m-0 text-sm font-semibold text-fg-strong">{REHEARSAL_PAGE.lessons}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1 sm:max-w-72">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-muted"
            />
            <Input
              aria-label={REHEARSAL_PAGE.search}
              placeholder={REHEARSAL_PAGE.search}
              className="pl-8"
              value={filter.query}
              onChange={(e) => set({ query: e.target.value })}
            />
          </div>
          <button
            type="button"
            aria-pressed={!isFiltered({ ...filter, query: '' })}
            className={`${CHIP} ${chip(!filter.notDone && !filter.underTen && filter.need === '')}`}
            onClick={() => set({ notDone: false, underTen: false, need: '' })}
          >
            {REHEARSAL_PAGE.all}
          </button>
          <button
            type="button"
            aria-pressed={filter.notDone}
            className={`${CHIP} ${chip(filter.notDone)}`}
            onClick={() => set({ notDone: !filter.notDone })}
          >
            {REHEARSAL_PAGE.notDone}
          </button>
          <button
            type="button"
            aria-pressed={filter.underTen}
            className={`${CHIP} ${chip(filter.underTen)}`}
            onClick={() => set({ underTen: !filter.underTen })}
          >
            {REHEARSAL_PAGE.underTen}
          </button>
          {needs.length > 0 ? (
            <Select
              aria-label={REHEARSAL_PAGE.roles}
              value={filter.need === '' ? ANY : filter.need}
              set={filter.need !== ''}
              onValueChange={(need) => set({ need: need === ANY ? '' : need })}
              options={[
                { value: ANY, label: REHEARSAL_PAGE.anyNeed },
                ...needs.map((n) => ({ value: n, label: n })),
              ]}
              className="w-44"
            />
          ) : null}
        </div>
        {shown.length > 0 ? (
          <LessonList lessons={shown} {...act} />
        ) : (
          <StateView
            art="lens"
            state={isFiltered(filter) ? 'filtered' : 'empty'}
            title={isFiltered(filter) ? REHEARSAL_PAGE.noMatch : REHEARSAL_PAGE.noLessons}
            action={
              isFiltered(filter) ? (
                <Button variant="outline" onClick={() => setFilter(NO_FILTER)}>
                  {REHEARSAL_PAGE.clear}
                </Button>
              ) : undefined
            }
          />
        )}
      </section>
    </div>
  );
}

/** The routed page: lessons, progress and practice items of whoever is signed in. */
export function RehearsalPage() {
  const scope = useAdminScope();
  const tours = useTours();
  const viewer = useViewer();
  const { all } = usePageLessons();
  const orgId = scope?.kind === 'org' ? scope.orgId : undefined;
  const practice = usePracticeItems(orgId);
  const discard = useDiscardAllPractice(orgId);
  if (!viewer || !tours) return <SkeletonRows />;
  return (
    <RehearsalView
      lessons={all}
      progress={tours.lessons}
      viewer={viewer}
      practiceCount={practice.data?.items.length ?? 0}
      onStart={(id, resume) => tours.startLesson(id, { resume })}
      onDiscard={async () => (await discard.mutateAsync()).failed.length}
    />
  );
}
