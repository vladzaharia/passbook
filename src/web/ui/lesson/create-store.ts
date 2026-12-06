import type { LessonContext, SetLessonProgress } from '../../../shared/contracts/tours.ts';
import type { LessonDefinition, LessonStep } from '../../../shared/tours/lesson-types.ts';
import { TARGET_WAIT_MS } from '../tour/engine/targets.ts';
import { entityKinds, evaluate, type Mark, type Snapshot } from './evaluate.ts';
import { toView } from './lesson-view.ts';
import { flatIndex, IDLE, type LessonAction, lessonReducer, locate } from './machine.ts';
import { createObserver, type Observer } from './observe.ts';
import { findTarget, labelOf, watchDom } from './probes.ts';
import type { LessonMadeView, LessonView } from './store.ts';
import {
  buildSnapshot,
  checkOf,
  kindLabel,
  type LessonEngine,
  labelOfRow,
  type Made,
  type StoreDeps,
} from './store-support.ts';

export type { LessonEngine, StartOptions, StoreDeps } from './store-support.ts';

/** How long a passed step stays on screen before the next one. */
export const SETTLE_MS = 600;

export function createLessonStore(deps: StoreDeps): LessonEngine {
  const root = deps.root ?? document;
  const waitMs = deps.waitMs ?? TARGET_WAIT_MS;
  const settleMs = deps.settleMs ?? SETTLE_MS;
  const listeners = new Set<() => void>();
  let def: LessonDefinition | null = null;
  let context: LessonContext | null = null;
  let state = IDLE;
  let hintOpen = false;
  let collapsed = false;
  let made: Made[] = [];
  let clicked = new Set<string>();
  let pressedNext = false;
  let view: LessonView | null = null;
  let seekTimer: ReturnType<typeof setTimeout> | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let watchers: Array<() => void> = [];
  let observer: Observer | null = null;

  const step = () => def?.chapters[state.chapter]?.steps[state.step];

  function emit() {
    const current = step();
    const finished = state.phase === 'finished';
    const madeViews: LessonMadeView[] = made.map((m) => ({
      id: m.id,
      kind: kindLabel(m.kind),
      label: m.label,
    }));
    view = def
      ? toView(def, state, {
          hintOpen,
          collapsed,
          control: current ? labelOf(current.target, root) : null,
          made: madeViews,
          upNext: finished ? (deps.upNext?.(def.id) ?? null) : null,
        })
      : null;
    for (const l of listeners) l();
  }

  function write(status: SetLessonProgress['status'], chapter: number, at: number) {
    if (!def) return;
    const plan = state.plan;
    deps.save(def.id, {
      status,
      step: flatIndex(plan, chapter, at),
      chapter,
      version: def.version,
      context,
    });
  }

  function persist(prev: typeof state) {
    if (!def) return;
    if (state.phase === 'finished') {
      if (state.outcome === 'done') {
        const last = state.plan.length - 1;
        write('done', last, Math.max((state.plan[last]?.steps ?? 1) - 1, 0));
      }
    } else if (
      state.phase === 'seeking' &&
      (prev.phase === 'idle' || prev.chapter !== state.chapter || prev.step !== state.step)
    ) {
      write('started', state.chapter, state.step);
    }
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
      pressedNext = false;
      hintOpen = false;
    }
    persist(prev);
    if (state.phase === 'finished' || state.phase === 'idle') unwatch();
    emit();
  }

  function remember(marks: readonly Mark[], snap: Snapshot) {
    let changed = false;
    for (const mark of marks) {
      if (made.some((m) => m.name === mark.name && m.id === mark.id)) continue;
      const row = snap.entities[mark.kind]?.find((r) => r.id === mark.id);
      made = [
        ...made.filter((m) => m.name !== mark.name),
        { ...mark, label: labelOfRow(row, mark.id) },
      ];
      if (def) deps.onMade?.(def.id, mark);
      changed = true;
    }
    return changed;
  }

  /** One look at the page for the current phase. */
  function look() {
    const current = step();
    if (!current) return;
    const here = deps.route.current().id;
    if (state.phase === 'seeking') {
      if (findTarget(current.target, root).length)
        dispatch({ type: 'found', route: deps.route.current() });
    } else if (state.phase === 'step') {
      const check = checkOf(current);
      const snap = buildSnapshot(deps, root, {
        check,
        context,
        made,
        clicked,
        next: pressedNext,
      });
      const verdict = evaluate(check, snap);
      if (verdict.ok) {
        remember(verdict.marks, snap);
        dispatch({ type: 'passed' });
      } else if (here !== state.anchor?.id) {
        dispatch({ type: 'route', ok: false });
      }
    } else if (state.phase === 'wrongTurn') {
      if (here === state.anchor?.id) dispatch({ type: 'route', ok: true });
    } else if (state.phase === 'passed' && current.kind === 'point') {
      dispatch({ type: 'advance' });
    }
  }

  function arm() {
    const current = step();
    if (state.phase === 'seeking') {
      seekTimer ??= setTimeout(() => {
        seekTimer = null;
        look();
        if (state.phase === 'seeking' && current)
          dispatch({ type: 'missing', need: current.target });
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
      const plan = next.chapters.map((c) => ({
        steps: c.steps.length,
        blocked: deps.isBlocked(next.blockedUntil) || deps.isBlocked(c.blockedUntil),
      }));
      const r = opts.resume;
      const at = r
        ? r.version === next.version
          ? locate(plan, r.step)
          : { chapter: r.chapter }
        : undefined;
      dispatch({ type: 'start', lessonId: next.id, plan, at });
      if (state.phase === 'seeking') {
        watch();
        settle();
      }
    },
    end() {
      if (state.phase !== 'idle' && state.phase !== 'finished')
        write('dismissed', state.chapter, state.step);
      reset();
    },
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
        if (step()?.kind === 'point' && state.phase === 'step') {
          pressedNext = true;
          settle();
        } else {
          dispatch({ type: 'skip' });
          settle();
        }
      },
      pause() {
        dispatch({ type: 'pause' });
      },
      resume() {
        dispatch({ type: 'resume' });
        settle();
      },
      back() {
        if (state.phase === 'wrongTurn' && state.anchor) deps.navigate?.(state.anchor);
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
      startNext() {
        if (def) deps.onStartNext?.(def.id, deps.upNext?.(def.id)?.id ?? null);
        reset();
      },
    },
  };
}
