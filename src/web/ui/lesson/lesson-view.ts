import type { LessonDefinition } from '../../../shared/tours/lesson-types.ts';
import { chapterState, type LessonState, position } from './machine.ts';
import type { LessonMadeView, LessonView } from './store.ts';

/** What the panel keeps beside the machine. */
export interface ViewExtras {
  hintOpen: boolean;
  collapsed: boolean;
  /** The current control in the UI's own words, read from the page. */
  control: string | null;
  made: readonly LessonMadeView[];
  /** The server refused this step's marks. */
  failed: boolean;
  upNext: { id: string; title: string } | null;
}

export const chapterId = (c: number) => `c${c}`;
export const stepId = (c: number, s: number) => `${c}.${s}`;

/** The panel's view of a lesson in progress; null while no lesson is. Pure. */
export function toView(
  def: LessonDefinition,
  state: LessonState,
  extras: ViewExtras,
): LessonView | null {
  if (state.phase === 'idle') return null;
  const chapter = def.chapters[state.chapter];
  const current = chapter?.steps[state.step];
  // A blocked chapter is already out of the count, so there is no "n of m" to show.
  const step = state.phase === 'finished' || state.phase === 'blocked' ? undefined : current;
  const { n, of } = position(state);
  return {
    lessonId: def.id,
    title: def.title,
    chapters: def.chapters.map((c, i) => ({
      id: chapterId(i),
      title: c.title,
      state: chapterState(state, i),
    })),
    step: step
      ? {
          id: stepId(state.chapter, state.step),
          title: step.title,
          body: step.body,
          control: extras.control,
          hint: step.hint ?? null,
          point: step.kind === 'point',
          n,
          of,
        }
      : null,
    phase: state.phase,
    hintOpen: extras.hintOpen,
    collapsed: extras.collapsed,
    tick: state.tick,
    blocked:
      state.phase === 'blocked' && state.lack
        ? {
            need: current?.title ?? state.lack.need,
            next: state.lack.next === null ? null : chapterId(state.lack.next),
          }
        : null,
    made: extras.made,
    failed: extras.failed,
    upNext: extras.upNext,
  };
}
