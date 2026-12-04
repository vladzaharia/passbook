import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { TOUR_LOADERS } from '../../../../generated/tour-loaders.ts';
import type { TourDefinition, TourStep } from '../../../../shared/tours/types.ts';
import { BELOW_LG, useMediaQuery } from '../../../lib/media.ts';
import { inertExcept } from '../../inert-outside.ts';
import type { TourEnd, TourRequest } from '../tour-host.tsx';
import { CoachCard } from './coach-card.tsx';
import { canGoBack, IDLE, isLast, position, tourReducer } from './machine.ts';
import { Spotlight } from './spotlight.tsx';
import { type Box, foreignDialogOpen, targetIds, unionBox, waitForTargets } from './targets.ts';
import './tour.css';

interface TourModule {
  tour: TourDefinition;
  sandboxSkips?: readonly string[];
  fallbacks?: Readonly<Record<string, TourStep>>;
}

export interface TourEngineProps {
  request: TourRequest;
  /** The scope's root path; step routes are relative to it. */
  root: string;
  sandbox: boolean;
  onStep: (tour: TourDefinition, step: number) => void;
  onEnd: (tour: TourDefinition, end: TourEnd, step: number) => void;
}

const settle = () =>
  (
    document as Document & { activeViewTransition?: { finished: Promise<void> } }
  ).activeViewTransition?.finished.catch(() => undefined) ?? Promise.resolve();

/** Runs one tour: route handoff, target lookup, spotlight, card and the page made inert around them. */
export function TourEngine({ request, root, sandbox, onStep, onEnd }: TourEngineProps) {
  const [s, dispatch] = useReducer(tourReducer, IDLE);
  const [tour, setTour] = useState<TourDefinition | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const targets = useRef<HTMLElement[]>([]);
  const narrow = useMediaQuery(BELOW_LG);
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const last = useRef({ index: 0 });
  const step = s.phase === 'idle' ? undefined : s.steps[s.index];
  const showing = s.phase === 'showing' && !s.hidden;

  // Load the tour's data and start it.
  useEffect(() => {
    let live = true;
    const load = TOUR_LOADERS[request.tourId as keyof typeof TOUR_LOADERS];
    void load?.().then((mod: TourModule) => {
      if (!live) return;
      const skips = sandbox ? (mod.sandboxSkips ?? []) : [];
      const steps = mod.tour.steps.filter((x) => !skips.includes(x.target));
      setTour(mod.tour);
      dispatch({
        type: 'start',
        tourId: mod.tour.id,
        steps,
        fallbacks: mod.fallbacks,
        at: request.at,
      });
    });
    return () => {
      live = false;
    };
  }, [request, sandbox]);

  // Seeking: hide the scrim, go to the step's route, wait out the view transition, find the target.
  // pathname is read once per seek; a change while seeking is our own navigation.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a seek runs once per step
  useEffect(() => {
    if (s.phase !== 'seeking' || !step || !tour) return;
    const ctrl = new AbortController();
    setBox(null);
    void (async () => {
      const route = step.route ?? (s.index === (request.at ?? 0) ? tour.where : undefined);
      const to = `${root}${route ?? ''}`;
      if (route !== undefined && pathname !== to) {
        await navigate({ to });
        await settle();
      }
      const els = await waitForTargets(targetIds(step, narrow), ctrl.signal);
      if (ctrl.signal.aborted) return;
      targets.current = els;
      if (els.length) {
        els[0]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        dispatch({ type: 'found' });
      } else dispatch({ type: 'missing' });
    })();
    return () => ctrl.abort();
  }, [s.phase, s.index, step, tour, narrow]);

  // Showing: track the target's box through scroll and resize.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new step means new targets to measure
  useEffect(() => {
    if (s.phase !== 'showing') return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setBox(unionBox(targets.current)));
    };
    measure();
    addEventListener('scroll', measure, true);
    addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener('scroll', measure, true);
      removeEventListener('resize', measure);
    };
  }, [s.phase, s.index]);

  // Record each step shown.
  useEffect(() => {
    if (s.phase !== 'showing' || !tour) return;
    last.current.index = s.index;
    onStep(tour, s.index);
  }, [s.phase, s.index, tour, onStep]);

  // A foreign dialog hides the tour; on a `do` step it means the step was done.
  useEffect(() => {
    if (s.phase === 'idle' || step?.within === 'dialog') return;
    const check = () => {
      const open = foreignDialogOpen();
      if (open && s.phase === 'showing' && step?.kind === 'do') dispatch({ type: 'advance' });
      else dispatch({ type: 'modal', open });
    };
    check();
    const mo = new MutationObserver(check);
    mo.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-state'],
    });
    return () => mo.disconnect();
  }, [s.phase, step]);

  // Leaving the route: a `do` step is done, a `point` step ends the tour.
  const shownAt = useRef<string | null>(null);
  useEffect(() => {
    if (s.phase !== 'showing') {
      shownAt.current = null;
      return;
    }
    if (shownAt.current === null) shownAt.current = pathname;
    else if (shownAt.current !== pathname)
      dispatch({ type: step?.kind === 'do' ? 'advance' : 'end' });
  }, [s.phase, pathname, step]);

  // A `do` step completes when its target is used.
  useEffect(() => {
    if (s.phase !== 'showing' || step?.kind !== 'do') return;
    const els = targets.current;
    const use = () => dispatch({ type: 'advance' });
    for (const el of els) el.addEventListener('click', use, { capture: true });
    return () => {
      for (const el of els) el.removeEventListener('click', use, { capture: true });
    };
  }, [s.phase, step]);

  // Only the card (and a `do` step's target) stay reachable.
  useEffect(() => {
    if (!showing || !box) return;
    const wrapper = document.querySelector('[data-tour-own]')?.parentElement;
    if (!wrapper) return;
    return inertExcept([wrapper, ...(step?.kind === 'do' ? targets.current : [])]);
  }, [showing, box, step]);

  // The end: report it once, with the last step shown.
  useEffect(() => {
    if (s.phase !== 'idle' || !s.outcome || !tour) return;
    onEnd(tour, s.outcome, last.current.index);
    setTour(null);
    // An early end hands focus to the Tours button, where the tour resumes.
    if (s.outcome === 'dismissed')
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>('[data-tour="tours-button"]')?.focus(),
      );
  }, [s.phase, s.outcome, tour, onEnd]);

  const anchor = useMemo(
    () => ({
      current: {
        getBoundingClientRect: () => {
          const b = unionBox(targets.current);
          return b
            ? new DOMRect(b.left - 6, b.top - 6, b.width + 12, b.height + 12)
            : new DOMRect();
        },
      },
    }),
    [],
  );
  if (s.phase === 'idle' || !step) return null;
  const { n, m } = position(s);
  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {showing ? `Step ${n} of ${m}: ${step.title}` : ''}
      </div>
      <Spotlight box={s.phase === 'showing' ? box : null} hidden={s.hidden} />
      {s.phase === 'showing' && box ? (
        <CoachCard
          step={step}
          n={n}
          m={m}
          canBack={canGoBack(s)}
          last={isLast(s)}
          anchor={anchor}
          look={{ x: box.left + box.width / 2, y: box.top + box.height / 2 }}
          hidden={s.hidden}
          onNext={() => dispatch({ type: 'next' })}
          onBack={() => dispatch({ type: 'back' })}
          onSkip={() => dispatch({ type: 'advance' })}
          onEnd={() => dispatch({ type: 'end' })}
        />
      ) : null}
    </>
  );
}
