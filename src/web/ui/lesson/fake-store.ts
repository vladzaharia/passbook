import type { LessonActions, LessonPanelStore, LessonView } from './store.ts';

export const SAMPLE_VIEW: LessonView = {
  lessonId: 'make-a-template',
  title: 'Make a template',
  chapters: [
    { id: 'start', title: 'Start', state: 'done' },
    { id: 'design', title: 'Design', state: 'current' },
    { id: 'fields', title: 'Fields', state: 'todo' },
    { id: 'save', title: 'Save', state: 'todo' },
  ],
  step: {
    id: 'name',
    title: 'Name the template',
    body: 'Type a name for the new template.',
    control: 'Template name',
    hint: 'The field is at the top of the form.',
    point: false,
    n: 3,
    of: 9,
  },
  phase: 'step',
  hintOpen: false,
  collapsed: false,
  tick: 0,
  blocked: null,
  made: [],
  failed: false,
  upNext: null,
};

export type FakeLessonStore = LessonPanelStore & {
  set(patch: Partial<LessonView> | null): void;
  calls: string[];
};

/** A store with no engine behind it: tests and the dev harness drive it by `set`. */
export function createFakeLessonStore(initial: LessonView | null = SAMPLE_VIEW): FakeLessonStore {
  let view = initial;
  const listeners = new Set<() => void>();
  const calls: string[] = [];
  const set = (patch: Partial<LessonView> | null) => {
    view = patch === null ? null : view ? { ...view, ...patch } : (patch as LessonView);
    for (const l of listeners) l();
  };
  const log = (name: string) => () => {
    calls.push(name);
  };
  const actions: LessonActions = {
    showMe: log('showMe'),
    toggleHint: () => {
      calls.push('toggleHint');
      if (view) set({ hintOpen: !view.hintOpen });
    },
    skip: log('skip'),
    pause: () => {
      calls.push('pause');
      set({ phase: 'paused' });
    },
    resume: () => {
      calls.push('resume');
      set({ phase: 'step' });
    },
    back: log('back'),
    setCollapsed: (collapsed) => {
      calls.push(`setCollapsed:${collapsed}`);
      set({ collapsed });
    },
    nextChapter: log('nextChapter'),
    keep: log('keep'),
    discard: log('discard'),
    startNext: log('startNext'),
    end: log('end'),
  };
  return {
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSnapshot: () => view,
    actions,
    set,
    calls,
  };
}
