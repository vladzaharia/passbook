import { useRouterState } from '@tanstack/react-router';
import {
  Component,
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { LESSON_META, TOUR_INDEX } from '../../../generated/tour-index.ts';
import type { LessonContext, SetTourProgress } from '../../../shared/contracts/tours.ts';
import type { LessonMeta } from '../../../shared/tours/lesson-types.ts';
import type { TourDefinition } from '../../../shared/tours/types.ts';
import { getMode, setMode } from '../../lib/mode.ts';
import { useAdminScope, useOrgScope } from '../../lib/org-filter.tsx';
import { setPerson } from '../../lib/person.ts';
import { scopePath } from '../../lib/scope.ts';
import { useSession } from '../../lib/session.ts';
import { availableLessons, REHEARSAL_ON } from '../lesson/catalog.ts';
import { useEndTestOnlyLesson } from '../lesson/end-test-only.ts';
import { type LessonProgressMap, useLessonProgress } from '../lesson/progress.ts';
import { useLessonResume } from '../lesson/resume.ts';
import type { LessonControl, LessonRequest } from '../lesson/runtime.tsx';
import { toast } from '../toaster.tsx';
import { markPointerSeen, pointerSeen } from './pointer.ts';
import {
  mayDismissWelcome,
  mayWriteProgress,
  type ProgressMap,
  useSetTourProgress,
  useTourProgress,
} from './progress.ts';

export interface TourRequest {
  tourId: string;
  at?: number;
}
export type TourEnd = 'done' | 'dismissed' | 'quiet';

export interface ToursApi {
  progress: ProgressMap;
  /** The tour running now. */
  active: string | null;
  /** The one-time "Tours are here" pointer is due. */
  pointer: boolean;
  start: (tourId: string, at?: number) => void;
  clearPointer: () => void;
  openWelcome: () => void;
  /** The Tours popover: the top-bar button opens it, and the phone's account menu row. */
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  lessons: LessonProgressMap;
  activeLesson: string | null;
  /** Whether this person can run the lesson here (scope, capabilities, blocker). */
  canStartLesson: (lessonId: string) => boolean;
  /** Starts a lesson (Test mode, kit, panel). One guidance at a time: it ends a running tour. */
  startLesson: (
    lessonId: string,
    opts?: { context?: LessonContext | null; resume?: boolean },
  ) => void;
}

const ToursContext = createContext<ToursApi | null>(null);
/** Null outside the console layout. */
export const useTours = () => useContext(ToursContext);

const Engine = lazy(() => import('./engine/engine.tsx').then((m) => ({ default: m.TourEngine })));
const Lesson = lazy(() =>
  import('../lesson/runtime.tsx').then((m) => ({ default: m.LessonRuntime })),
);
const Welcome = lazy(() =>
  import('./engine/welcome-dialog.tsx').then((m) => ({ default: m.WelcomeDialog })),
);

/** A chunk that fails to load (a stale tab after a deploy) drops the tour quietly instead of the console. */
export class QuietBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(err: unknown) {
    // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the one stable code
    console.error('tours.chunk_failed', err);
    this.props.onError();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** How long a lesson keeps its scope while a bare link redirects. */
const SCOPE_GRACE_MS = 1500;
const WELCOME_TOUR = 'console';
/** The welcome waits for the page to paint and settle. */
const WELCOME_DELAY_MS = 600;
const versionOf = (id: string) => TOUR_INDEX.find((t) => t.id === id)?.version ?? 1;

/**
 * The console's tours: progress, the welcome on a person's first console load, and the engine,
 * which loads as the `tour` chunk only when a tour runs.
 */
export function TourHost({ children }: { children: ReactNode }) {
  const { authed } = useSession();
  setPerson(authed?.user.id);
  const liveScope = useAdminScope();
  // A bare link (/admin/passes/new) has no scope for a moment before it redirects; a running
  // lesson must outlive that, but not a page that stays unscoped.
  const lastScope = useRef(liveScope);
  const [scopeLost, setScopeLost] = useState(false);
  if (liveScope) lastScope.current = liveScope;
  useEffect(() => {
    if (liveScope) return setScopeLost(false);
    const t = setTimeout(() => setScopeLost(true), SCOPE_GRACE_MS);
    return () => clearTimeout(t);
  }, [liveScope]);
  const scope = liveScope ?? (scopeLost ? undefined : lastScope.current);
  const { membership } = useOrgScope();
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const { progress, settled } = useTourProgress(Boolean(authed));
  const save = useSetTourProgress();
  const [request, setRequest] = useState<TourRequest | null>(null);
  const [lesson, setLesson] = useState<LessonRequest | null>(null);
  const lessonControl = useRef<LessonControl | null>(null);
  const pausedByTour = useRef(false);
  const lessonSeq = useRef(0);
  const { progress: lessons, settled: lessonsSettled } = useLessonProgress(
    Boolean(authed) && REHEARSAL_ON,
  );
  const [welcome, setWelcome] = useState(false);
  const [pointer, setPointer] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const inOrg = scope?.kind === 'org' && Boolean(membership);
  const row = progress[WELCOME_TOUR];
  const orgId = scope?.kind === 'org' ? scope.orgId : null;
  // The legacy template links redirect through a page with no scope; a running lesson rides it out.
  const heldOrg = useRef<string | null>(null);
  if (orgId || !lesson) heldOrg.current = orgId;
  const lessonOrgId = orgId ?? heldOrg.current;
  const caps = membership?.capabilities;
  const where = useMemo(
    () => ({ kind: orgId ? ('org' as const) : ('platform' as const), caps: caps ?? [] }),
    [orgId, caps],
  );
  const onPlatform = scope?.kind === 'platform';
  const lessonsRef = useRef(lessons);
  lessonsRef.current = lessons;

  useEffect(() => {
    if (!authed || !inOrg || row || !settled || request || lesson || /\/new(\/|$)/.test(pathname))
      return;
    const t = setTimeout(() => {
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"]'))
        return;
      setWelcome(true);
      save(WELCOME_TOUR, { status: 'offered', step: 0, version: versionOf(WELCOME_TOUR) });
    }, WELCOME_DELAY_MS);
    return () => clearTimeout(t);
  }, [authed, inOrg, row, settled, request, lesson, pathname, save]);

  const canStartLesson = useCallback(
    (lessonId: string) =>
      availableLessons(where, import.meta.env.DEV).some((l) => l.id === lessonId),
    [where],
  );

  const startLesson = useCallback(
    (lessonId: string, opts?: { context?: LessonContext | null; resume?: boolean }) => {
      if (!REHEARSAL_ON || !canStartLesson(lessonId)) return;
      // No context off an org page: the server checks each id against an org.
      const row = opts?.resume ? lessonsRef.current[lessonId] : undefined;
      const context = orgId ? (opts?.context ?? row?.context ?? null) : null;
      const required =
        (LESSON_META as readonly LessonMeta[]).find((l) => l.id === lessonId)?.requiresContext ??
        [];
      if (required.some((key) => !context?.[key as keyof LessonContext])) return;
      // Practice items are Test items: an org lesson runs in Test. Platform pages ignore the mode.
      if (orgId && getMode() !== 'test') setMode('test');
      setWelcome(false);
      setRequest(null);
      pausedByTour.current = false;
      setLesson({
        lessonId,
        context,
        resume: row
          ? {
              step: row.step,
              chapter: row.chapter,
              version: row.version,
              context,
              startedAt: row.startedAt ?? null,
            }
          : undefined,
        nonce: ++lessonSeq.current,
      });
    },
    [orgId, canStartLesson],
  );

  const idle = !!lessonsSettled && !!authed && !lesson && !request && !welcome;
  useLessonResume({ idle, orgId, onPlatform, where, lessons, startLesson });
  useEndTestOnlyLesson(lesson?.lessonId ?? null, lessonsRef, () => setLesson(null));

  const raisePointer = useCallback(() => {
    if (pointerSeen()) return;
    markPointerSeen();
    setPointer(true);
  }, []);

  const api = useMemo<ToursApi>(
    () => ({
      progress,
      active: request?.tourId ?? null,
      pointer,
      start: (tourId, at) => {
        setWelcome(false);
        // One guidance at a time: a tour pauses the lesson, which comes back when the tour ends.
        pausedByTour.current = lessonControl.current?.pauseForTour() ?? false;
        setRequest({ tourId, at });
      },
      clearPointer: () => {
        setPointer(false);
        markPointerSeen();
      },
      openWelcome: () => setWelcome(true),
      menuOpen,
      setMenuOpen,
      lessons,
      activeLesson: lesson?.lessonId ?? null,
      canStartLesson,
      startLesson,
    }),
    [progress, request, pointer, menuOpen, lessons, lesson, canStartLesson, startLesson],
  );

  const endGuidance = useCallback(() => {
    setRequest(null);
    if (pausedByTour.current) lessonControl.current?.resume();
    pausedByTour.current = false;
  }, []);

  const latest = useRef(progress);
  latest.current = progress;
  const write = useCallback(
    (tour: TourDefinition, next: SetTourProgress) => {
      if (mayWriteProgress(latest.current[tour.id], next)) save(tour.id, next);
    },
    [save],
  );
  const onStep = useCallback(
    (tour: TourDefinition, step: number) =>
      write(tour, { status: 'started', step, version: tour.version }),
    [write],
  );
  const onEnd = useCallback(
    (tour: TourDefinition, end: TourEnd, step: number) => {
      endGuidance();
      if (end === 'quiet') return;
      write(tour, { status: end, step, version: tour.version });
      if (end === 'dismissed') raisePointer();
      else if (tour.offer === 'welcome') toast.success('Tour finished');
    },
    [write, raisePointer, endGuidance],
  );

  return (
    <ToursContext.Provider value={api}>
      {children}
      {request && scope ? (
        <QuietBoundary key={request.tourId} onError={endGuidance}>
          <Suspense fallback={null}>
            <Engine
              request={request}
              root={scopePath(scope)}
              sandbox={Boolean(membership?.testOnly)}
              onStep={onStep}
              onEnd={onEnd}
              onFail={endGuidance}
            />
          </Suspense>
        </QuietBoundary>
      ) : null}
      {lesson && (scope || lessonOrgId) ? (
        <QuietBoundary
          key={lesson.nonce}
          onError={() => setLesson((cur) => (cur?.nonce === lesson.nonce ? null : cur))}
        >
          <Suspense fallback={null}>
            <Lesson
              request={lesson}
              orgId={lessonOrgId}
              where={lessonOrgId === orgId ? where : { kind: 'org', caps: [] }}
              control={lessonControl}
              startLesson={startLesson}
              closeMenu={() => setMenuOpen(false)}
              onEnd={(nonce) => setLesson((cur) => (cur?.nonce === nonce ? null : cur))}
            />
          </Suspense>
        </QuietBoundary>
      ) : null}
      {welcome ? (
        <QuietBoundary onError={() => setWelcome(false)}>
          <Suspense fallback={null}>
            <Welcome
              onPick={startLesson}
              onLook={() => api.start(WELCOME_TOUR)}
              onLater={() => {
                setWelcome(false);
                if (mayDismissWelcome(row)) {
                  save(WELCOME_TOUR, {
                    status: 'dismissed',
                    step: 0,
                    version: versionOf(WELCOME_TOUR),
                  });
                  raisePointer();
                }
              }}
            />
          </Suspense>
        </QuietBoundary>
      ) : null}
    </ToursContext.Provider>
  );
}
