import type { LessonContext } from '../../../shared/contracts/tours.ts';
import type { LessonDefinition, LessonStep } from '../../../shared/tours/lesson-types.ts';
import { entityKinds, evaluate, type Mark, type Snapshot } from './evaluate.ts';
import { toView } from './lesson-view.ts';
import { IDLE, type LessonAction, lessonReducer, type RouteRef } from './machine.ts';
import { createObserver, type Observer } from './observe.ts';
import { findTarget, labelOf, watchDom } from './probes.ts';
import { progressFor, rowAt } from './progress-writes.ts';
import {
  afterClick,
  firstRoute,
  onLessonRoute,
  routeKey,
  seekGaveUp,
  wandered,
} from './route-guard.ts';
import type { LessonView } from './store.ts';
import {
  buildSnapshot,
  checkOf,
  type LessonEngine,
  type Made,
  madeViewsOf,
  planOf,
  rememberMarks,
  resumeAt,
  type StoreDeps,
} from './store-support.ts';

export type { LessonEngine, StoreDeps } from './store-support.ts';

/** How long a passed step stays on screen before the next one. */
export const SETTLE_MS = 600;
/**
 * How long a control may take to appear before its chapter is given up. Longer than the v1 tour's
 * wait: a lesson's next page may load data first. The wait starts over when the page changes.
 */
export const LESSON_WAIT_MS = 4500;
/** Clock skew allowed between this page and the server for `since` checks. */
const START_SKEW_MS = 15_000;
const stampKey = (lessonId: string) => `lesson-start:${lessonId}`;
/** The start of a run, kept in this browser so a reload keeps the cut-off: absent when none was kept. */
function readStamp(lessonId: string): number | undefined {
  if (typeof localStorage === 'undefined') return undefined;
  const n = Number(localStorage.getItem(stampKey(lessonId)));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}
function writeStamp(lessonId: string, at: number | undefined): void {
  if (typeof localStorage === 'undefined') return;
  if (at === undefined) localStorage.removeItem(stampKey(lessonId));
  else localStorage.setItem(stampKey(lessonId), String(at));
}

export function createLessonStore(deps: StoreDeps): LessonEngine {
  const root = deps.root ?? document;
  const waitMs = deps.waitMs ?? LESSON_WAIT_MS;
  const settleMs = deps.settleMs ?? SETTLE_MS;
  const listeners = new Set<() => void>();
  let def: LessonDefinition | null = null;
  let context: LessonContext | null = null;
  let state = IDLE;
  let hintOpen = false;
  let collapsed = false;
  let made: Made[] = [];
  let clicked = new Set<string>();
  /** The page a click on the step's own control led to: seen as part of the step. */
  let reanchor: RouteRef | null = null;
  let pressedNext = false;
  /** When this run began, less clock skew; a resume restores the kept stamp, and with none a `since` check fails closed. */
  let startedAt: number | undefined;
  let view: LessonView | null = null;
  let seekTimer: ReturnType<typeof setTimeout> | null = null;
  let seekKey = '';
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let watchers: Array<() => void> = [];
  let observer: Observer | null = null;

  const step = () => def?.chapters[state.chapter]?.steps[state.step];

  function emit() {
    const current = step();
    const finished = state.phase === 'finished';
    view = def
      ? toView(def, state, {
          hintOpen,
          collapsed,
          control: current ? labelOf(current.target, root) : null,
          made: madeViewsOf(made),
          upNext: finished ? (deps.upNext?.(def.id) ?? null) : null,
        })
      : null;
    for (const l of listeners) l();
  }

  function clearTimers() {
    if (seekTimer) clearTimeout(seekTimer);
    if (settleTimer) clearTimeout(settleTimer);
    seekTimer = null;
    settleTimer = null;
  }

  function unwatch() {
    observer?.stop();
    observer = null;
    for (const off of watchers) off();
    watchers = [];
  }

  function dispatch(action: LessonAction) {
    const prev = state;
    state = lessonReducer(prev, action);
    if (state === prev) return;
    clearTimers();
    if (prev.phase === 'idle' || prev.chapter !== state.chapter || prev.step !== state.step) {
      clicked = new Set();
      reanchor = null;
      pressedNext = false;
      hintOpen = false;
    }
    const row = def ? progressFor(def, context, prev, state) : null;
    if (def && row) deps.save(def.id, row);
    if (state.phase === 'finished' || state.phase === 'idle') unwatch();
    emit();
  }

  function remember(marks: readonly Mark[], snap: Snapshot) {
    const next = rememberMarks(made, marks, snap);
    made = next.made;
    for (const mark of next.added) if (def) deps.onMade?.(def.id, mark);
  }

  /** One look at the page for the current phase. */
  function look() {
    const current = step();
    if (!current || !def) return;
    const here = deps.route.current();
    if (state.phase === 'seeking' || state.phase === 'blocked') {
      // From `blocked` a late control brings the chapter back.
      // An outside step has no control in the Console: there is nothing to find.
      const outside = state.phase === 'seeking' && current.in === 'outside';
      if (outside || findTarget(current.target, root).length)
        dispatch({ type: 'found', route: here });
    } else if (state.phase === 'step') {
      const check = checkOf(current);
      const snap = buildSnapshot(deps, root, {
        check,
        context,
        made,
        clicked,
        next: pressedNext,
        startedAt,
      });
      const verdict = evaluate(check, snap);
      if (verdict.ok) {
        remember(verdict.marks, snap);
        dispatch({ type: 'passed' });
      } else {
        reanchor = afterClick(state.anchor, reanchor, here, clicked.has(current.target));
        if (wandered(current, [state.anchor, reanchor], here))
          dispatch({ type: 'route', ok: false });
      }
    } else if (state.phase === 'wrongTurn') {
      const back = state.anchor
        ? !wandered(current, [state.anchor, reanchor], here)
        : onLessonRoute(def.routes, here);
      if (back) dispatch({ type: 'route', ok: true });
    } else if (state.phase === 'passed' && current.kind === 'point') {
      dispatch({ type: 'advance' });
    }
  }

  function arm() {
    const current = step();
    if (state.phase === 'seeking') {
      const at = routeKey(deps.route.current());
      // A new page gets the whole wait again.
      if (seekTimer && seekKey !== at) {
        clearTimeout(seekTimer);
        seekTimer = null;
      }
      seekKey = at;
      seekTimer ??= setTimeout(() => {
        seekTimer = null;
        look();
        if (state.phase === 'seeking' && current && def) {
          // Off the pages the lesson teaches the person is lost, not the chapter missing.
          dispatch(seekGaveUp(def.routes, deps.route.current(), current.target));
        }
        settle();
      }, waitMs);
    } else if (state.phase === 'passed') {
      settleTimer ??= setTimeout(() => {
        settleTimer = null;
        dispatch({ type: 'advance' });
        settle();
      }, settleMs);
    }
  }

  /** Looks until the phase holds still (a found step may already be done), then sets the timers. */
  function settle() {
    for (let i = 0; i < 6; i++) {
      const before = state;
      look();
      if (state === before) break;
    }
    arm();
  }

  function watch() {
    const current =
      observer ??
      createObserver({
        qc: deps.qc,
        adapters: deps.adapters,
        kinds: () => entityKinds(step() ? checkOf(step() as LessonStep) : undefined),
        scope: deps.scope,
        onChange: settle,
      });
    observer = current;
    watchers = [
      watchDom(
        {
          onClick: (id) => {
            clicked.add(id);
            current.trigger();
          },
          onChange: current.trigger,
        },
        root,
      ),
      deps.route.subscribe(current.trigger),
    ];
  }

  function reset() {
    clearTimers();
    unwatch();
    dispatch({ type: 'reset' });
    def = null;
    context = null;
    made = [];
    emit();
  }

  function endLesson() {
    if (def) writeStamp(def.id, undefined);
    if (def && state.phase !== 'idle' && state.phase !== 'finished')
      deps.save(def.id, rowAt(def, context, state, 'dismissed', state.chapter, state.step));
    reset();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => view,
    start(next, opts = {}) {
      reset();
      def = next;
      context = opts.context ?? opts.resume?.context ?? null;
      if (opts.resume) {
        // The server's stamp wins and refreshes the browser's cache; with neither, a `since` check fails closed.
        const server = opts.resume.startedAt ?? undefined;
        startedAt = server === undefined ? readStamp(next.id) : server - START_SKEW_MS;
        if (server !== undefined) writeStamp(next.id, startedAt);
      } else {
        startedAt = Date.now() - START_SKEW_MS;
        writeStamp(next.id, startedAt);
      }
      const plan = planOf(next, deps.isBlocked);
      const at = resumeAt(plan, next.version, opts.resume);
      dispatch({ type: 'start', lessonId: next.id, plan, at });
      if (state.phase === 'seeking') {
        watch();
        settle();
      }
    },
    end: endLesson,
    stop: reset,
    actions: {
      showMe() {
        const current = step();
        if (current) deps.spotlight?.(findTarget(current.target, root));
      },
      toggleHint() {
        hintOpen = !hintOpen;
        emit();
      },
      skip() {
        if (step()?.kind === 'point' && state.phase === 'step') pressedNext = true;
        else dispatch({ type: 'skip' });
        settle();
      },
      pause() {
        dispatch({ type: 'pause' });
      },
      resume() {
        dispatch({ type: 'resume' });
        settle();
      },
      back() {
        if (state.phase === 'wrongTurn') {
          const to =
            state.anchor ??
            (def ? firstRoute(def.routes, deps.route.current(), deps.scope()?.orgId) : null);
          if (to) deps.navigate?.(to);
        }
        dispatch({ type: 'back' });
        settle();
      },
      setCollapsed(next) {
        collapsed = next;
        emit();
      },
      nextChapter() {
        dispatch({ type: 'nextChapter' });
        settle();
      },
      keep() {
        if (def) {
          writeStamp(def.id, undefined);
          deps.onKeep?.(def.id);
        }
        reset();
      },
      discard() {
        if (def) {
          writeStamp(def.id, undefined);
          deps.onDiscard?.(def.id);
        }
        reset();
      },
      end: endLesson,
      startNext() {
        if (def) deps.onStartNext?.(def.id, deps.upNext?.(def.id)?.id ?? null);
        reset();
      },
    },
  };
}
