/**
 * What the lesson panel reads. RH3's engine implements `LessonPanelStore`; until then the panel is
 * driven by `createFakeLessonStore` (fake-store.ts). Panel state that must survive a remount (hint,
 * collapsed) lives here, not in the component.
 */
export type LessonPhase =
  | 'seeking'
  | 'step'
  | 'passed'
  | 'wrongTurn'
  | 'blocked'
  | 'paused'
  | 'finished';

export interface LessonStepView {
  id: string;
  title: string;
  /** One sentence. */
  body: string;
  /** The control, in the UI's own words ("Create template"). */
  control: string | null;
  hint: string | null;
  /** A read-and-Next step, not a checked one. */
  point: boolean;
  /** 1-based place among the lesson's steps. */
  n: number;
  of: number;
}

export interface LessonChapterView {
  id: string;
  title: string;
  state: 'done' | 'current' | 'todo' | 'skipped';
}

export interface LessonMadeView {
  id: string;
  /** "Template", "Pass". */
  kind: string;
  label: string;
}

export interface LessonView {
  lessonId: string;
  title: string;
  chapters: readonly LessonChapterView[];
  step: LessonStepView | null;
  phase: LessonPhase;
  hintOpen: boolean;
  collapsed: boolean;
  /** Counts up on every passed step, so the tick bounces once per pass. */
  tick: number;
  /** Phase `blocked`: what is missing, and the next reachable chapter. */
  blocked: { need: string; next: string | null } | null;
  /** Phase `finished`. */
  made: readonly LessonMadeView[];
  /** The current step could not be saved; clears when it passes. */
  failed: boolean;
  upNext: { id: string; title: string } | null;
}

export interface LessonActions {
  /** Spotlights the control with the v1 ring, no scrim. */
  showMe(): void;
  toggleHint(): void;
  /** Skip step; on a point step, Next. */
  skip(): void;
  pause(): void;
  resume(): void;
  /** Wrong turn: return to the lesson's screen. */
  back(): void;
  setCollapsed(collapsed: boolean): void;
  nextChapter(): void;
  keep(): void;
  discard(): void;
  startNext(): void;
  /** Leaves the lesson; its progress is dismissed, so it does not come back on reload. */
  end(): void;
}

export interface LessonPanelStore {
  subscribe(listener: () => void): () => void;
  /** Null while no lesson is active. */
  getSnapshot(): LessonView | null;
  actions: LessonActions;
}
