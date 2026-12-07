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

/** Tries per step for a mark that fails for a passing reason, and the first wait between them. */
const MARK_TRIES = 3;
const MARK_BACKOFF_MS = 1000;

/** A 4xx answer is the same on every try; a network error or a 5xx may pass. */
const isTerminal = (err: unknown): boolean => {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 429;
};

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
          failed: markFail?.key === stepKey() && state.phase === 'step',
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

  /** Marks being stored; the step passes only when the server has them. */
  let marking = false;
  /** Bumped on every reset, so a mark that settles after the run ended changes nothing. */
  let run = 0;
  /** The last refused mark: a 4xx is final for the step, anything else is retried with backoff. */
  let markFail: { key: string; tries: number; terminal: boolean; until: number } | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const stepKey = () => `${def?.id}:${state.chapter}:${state.step}`;

  function markBlocked(): boolean {
    const f = markFail;
    if (!f || f.key !== stepKey()) return false;
    return f.terminal || f.tries >= MARK_TRIES || Date.now() < f.until;
  }

  function markRefused(err: unknown, key: string) {
    const terminal = isTerminal(err);
    const tries = markFail?.key === key ? markFail.tries + 1 : 1;
    const until = Date.now() + MARK_BACKOFF_MS * 2 ** (tries - 1);
    markFail = { key, tries, terminal, until };
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    if (!terminal && tries < MARK_TRIES)
      retryTimer = setTimeout(() => {
        retryTimer = null;
        settle();
      }, until - Date.now());
  }

  /** True when the step may pass now; false while a mark is stored or after the server refused it. */
  function remember(marks: readonly Mark[], snap: Snapshot): boolean {
    if (marking || markBlocked()) return false;
    const before = made;
    const next = rememberMarks(made, marks, snap);
    made = next.made;
    if (!def || next.added.length === 0) return true;
    const lessonId = def.id;
    const at = state;
    const key = stepKey();
    const mine = run;
    marking = true;
    void Promise.all(next.added.map((m) => deps.onMade?.(lessonId, m))).then(
      () => {
        if (mine !== run) return;
        marking = false;
        markFail = null;
        if (def?.id === lessonId && state === at) {
          dispatch({ type: 'passed' });
          settle();
        }
      },
      (err) => {
        if (mine !== run) return;
        marking = false;
        made = before;
        markRefused(err, key);
        emit();
        deps.onMarkFailed?.(lessonId, err);
      },
    );
    return false;
  }

  /** One look at the page for the current phase. */
  function look() {
    const current = step();
    if (!current || !def) return;
    const here = deps.route.current();
    if (state.phase === 'seeking' || state.phase === 'blocked') {
      // From `blocked` a late control brings the chapter back.
      if (findTarget(current.target, root).length) dispatch({ type: 'found', route: here });
    } else if (state.phase === 'step') {
      const check = checkOf(current);
      const snap = buildSnapshot(deps, root, { check, context, made, clicked, next: pressedNext });
      const verdict = evaluate(check, snap);
      if (verdict.ok) {
        if (remember(verdict.marks, snap)) dispatch({ type: 'passed' });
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
    run++;
    marking = false;
    markFail = null;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    clearTimers();
    unwatch();
    dispatch({ type: 'reset' });
    def = null;
    context = null;
    made = [];
    emit();
  }

  function endLesson() {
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
        if (def) deps.onKeep?.(def.id);
        reset();
      },
      discard() {
        if (def) deps.onDiscard?.(def.id);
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
