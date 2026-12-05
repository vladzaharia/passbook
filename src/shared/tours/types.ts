/** `point` shows Next; `do` waits for the person to use the target. */
export type TourStepKind = 'point' | 'do';

export interface TourStep {
  /** The `data-tour` value of the element the step points at. */
  target: string;
  /** Used under 1024 px when `target` sits in the sidebar, which is a drawer there. */
  narrowTarget?: string;
  kind: TourStepKind;
  title: string;
  /** One sentence. */
  body: string;
  /** A path the step lives on, relative to the tour's scope root; the engine goes there first. */
  route?: string;
  /**
   * `dialog`: the step lives inside an open kit Dialog, so the tour stays up over it. By default
   * the tour hides while any dialog it did not open is up.
   */
  within?: 'dialog';
}

/** A titled run of steps; `from` and `to` are inclusive step indexes. Not shown yet. */
export interface TourChapter {
  title: string;
  from: number;
  to: number;
}

export interface TourDefinition {
  /** The file's name; also the id stored for a person's progress. */
  id: string;
  /** Raise it to offer a changed tour again. */
  version: number;
  /** The row label in the Tours menu. */
  title: string;
  /** Where the tour starts, relative to its scope root ('' is the overview). */
  where: string;
  scope: 'org' | 'platform';
  /** `welcome`: offered by the welcome dialog. `chip`: offered by the page's Tour chip. */
  offer: 'welcome' | 'chip';
  steps: readonly TourStep[];
  chapters?: readonly TourChapter[];
}
