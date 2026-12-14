import type { LessonDefinition, LessonStep } from '../../../shared/tours/lesson-types.ts';
import type { LessonAction, LessonState } from './machine.ts';
import { findTarget } from './probes.ts';
import { firstRoute } from './route-guard.ts';
import type { LessonActions } from './store.ts';
import type { StoreDeps } from './store-support.ts';

/** What the panel's buttons do, over the store's state. */
export function createActions(c: {
  deps: StoreDeps;
  root: Document;
  current(): { def: LessonDefinition | null; state: LessonState; step: LessonStep | undefined };
  dispatch(action: LessonAction): void;
  settle(): void;
  emit(): void;
  finish(done?: (lessonId: string) => void): void;
  endLesson(): void;
  reset(): void;
  toggleHint(): void;
  setCollapsed(next: boolean): void;
  pressNext(): void;
}): LessonActions {
  const { deps, dispatch, settle } = c;
  const then = (action: LessonAction) => () => {
    dispatch(action);
    settle();
  };
  return {
    showMe() {
      const { step } = c.current();
      if (step) deps.spotlight?.(findTarget(step.target, c.root));
    },
    toggleHint: () => {
      c.toggleHint();
      c.emit();
    },
    skip() {
      const { step, state } = c.current();
      if (step?.kind === 'point' && state.phase === 'step') c.pressNext();
      else dispatch({ type: 'skip' });
      settle();
    },
    pause: () => dispatch({ type: 'pause' }),
    resume: then({ type: 'resume' }),
    back() {
      const { def, state } = c.current();
      if (state.phase === 'wrongTurn') {
        const to =
          state.anchor ??
          (def ? firstRoute(def.routes, deps.route.current(), deps.scope()?.orgId) : null);
        if (to) deps.navigate?.(to);
      }
      then({ type: 'back' })();
    },
    setCollapsed: (next) => {
      c.setCollapsed(next);
      c.emit();
    },
    nextChapter: then({ type: 'nextChapter' }),
    keep: () => c.finish(deps.onKeep),
    discard: () => c.finish(deps.onDiscard),
    end: c.endLesson,
    startNext() {
      const { def } = c.current();
      if (def) deps.onStartNext?.(def.id, deps.upNext?.(def.id)?.id ?? null);
      c.reset();
    },
  };
}
