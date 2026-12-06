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
import { TOUR_INDEX } from '../../../generated/tour-index.ts';
import type { SetTourProgress } from '../../../shared/contracts/tours.ts';
import type { TourDefinition } from '../../../shared/tours/types.ts';
import { useAdminScope, useOrgScope } from '../../lib/org-filter.tsx';
import { personKey, setPerson } from '../../lib/person.ts';
import { scopePath } from '../../lib/scope.ts';
import { useSession } from '../../lib/session.ts';
import { toast } from '../toaster.tsx';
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
}

const ToursContext = createContext<ToursApi | null>(null);
/** Null outside the console layout. */
export const useTours = () => useContext(ToursContext);

const Engine = lazy(() => import('./engine/engine.tsx').then((m) => ({ default: m.TourEngine })));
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

const WELCOME_TOUR = 'console';
/** The welcome waits for the page to paint and settle. */
const WELCOME_DELAY_MS = 600;
const pointerKey = () => personKey('wl-tours-pointer');
const versionOf = (id: string) => TOUR_INDEX.find((t) => t.id === id)?.version ?? 1;

function markPointerSeen() {
  try {
    localStorage.setItem(pointerKey(), '1');
  } catch {
    // Storage blocked: the pointer may show once more.
  }
}

function pointerSeen(): boolean {
  try {
    return localStorage.getItem(pointerKey()) === '1';
  } catch {
    return true;
  }
}

/**
 * The console's tours: progress, the welcome on a person's first console load, and the engine,
 * which loads as the `tour` chunk only when a tour runs.
 */
export function TourHost({ children }: { children: ReactNode }) {
  const { authed } = useSession();
  setPerson(authed?.user.id);
  const scope = useAdminScope();
  const { membership } = useOrgScope();
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const { progress, settled } = useTourProgress(Boolean(authed));
  const save = useSetTourProgress();
  const [request, setRequest] = useState<TourRequest | null>(null);
  const [welcome, setWelcome] = useState(false);
  const [pointer, setPointer] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const inOrg = scope?.kind === 'org' && Boolean(membership);
  const row = progress[WELCOME_TOUR];

  useEffect(() => {
    if (!authed || !inOrg || row || !settled || request || /\/new(\/|$)/.test(pathname)) return;
    const t = setTimeout(() => {
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"]'))
        return;
      setWelcome(true);
      save(WELCOME_TOUR, { status: 'offered', step: 0, version: versionOf(WELCOME_TOUR) });
    }, WELCOME_DELAY_MS);
    return () => clearTimeout(t);
  }, [authed, inOrg, row, settled, request, pathname, save]);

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
        setRequest({ tourId, at });
      },
      clearPointer: () => {
        setPointer(false);
        markPointerSeen();
      },
      openWelcome: () => setWelcome(true),
      menuOpen,
      setMenuOpen,
    }),
    [progress, request, pointer, menuOpen],
  );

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
      setRequest(null);
      if (end === 'quiet') return;
      write(tour, { status: end, step, version: tour.version });
      if (end === 'dismissed') raisePointer();
      else if (tour.offer === 'welcome') toast.success('Tour finished');
    },
    [write, raisePointer],
  );

  return (
    <ToursContext.Provider value={api}>
      {children}
      {request && scope ? (
        <QuietBoundary key={request.tourId} onError={() => setRequest(null)}>
          <Suspense fallback={null}>
            <Engine
              request={request}
              root={scopePath(scope)}
              sandbox={Boolean(membership?.testOnly)}
              onStep={onStep}
              onEnd={onEnd}
              onFail={() => setRequest(null)}
            />
          </Suspense>
        </QuietBoundary>
      ) : null}
      {welcome ? (
        <QuietBoundary onError={() => setWelcome(false)}>
          <Suspense fallback={null}>
            <Welcome
              onStart={() => api.start(WELCOME_TOUR)}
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
