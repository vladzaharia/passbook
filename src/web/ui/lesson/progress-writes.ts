import type { LessonContext, SetLessonProgress } from '../../../shared/contracts/tours.ts';
import type { LessonDefinition } from '../../../shared/tours/lesson-types.ts';
import { flatIndex, type LessonState } from './machine.ts';

/** The progress row for a chapter and step, in the flat step index the server stores. */
export function rowAt(
  def: LessonDefinition,
  context: LessonContext | null,
  state: LessonState,
  status: SetLessonProgress['status'],
  chapter: number,
  step: number,
): SetLessonProgress {
  return {
    status,
    step: flatIndex(state.plan, chapter, step),
    chapter,
    version: def.version,
    context,
  };
}

/**
 * What a state change records: `started` when a new chapter or step is looked for (`restart` on a fresh start), `done` at a
 * finish the person earned (a quiet finish writes nothing). Everything else writes nothing.
 */
export function progressFor(
  def: LessonDefinition,
  context: LessonContext | null,
  prev: LessonState,
  state: LessonState,
  restart = false,
): SetLessonProgress | null {
  if (state.phase === 'finished') {
    if (state.outcome !== 'done') return null;
    const last = state.plan.length - 1;
    return rowAt(
      def,
      context,
      state,
      'done',
      last,
      Math.max((state.plan[last]?.steps ?? 1) - 1, 0),
    );
  }
  const moved = prev.phase === 'idle' || prev.chapter !== state.chapter || prev.step !== state.step;
  return state.phase === 'seeking' && moved
    ? {
        ...rowAt(def, context, state, 'started', state.chapter, state.step),
        ...(restart && { restart }),
      }
    : null;
}
