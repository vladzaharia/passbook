import type { EntitlementKey } from '../contracts/entitlements/registry.ts';
import type { OrgCapability } from '../contracts/org-membership.ts';
import type { TourStepKind } from './types.ts';

/** The `data-tour` value of an element. */
export type TargetId = string;

/** A web entity adapter's name: the file under `src/web/ui/lesson/entities/`. */
export type EntityKind = string;

/** A kit piece key: `template`, or `pass:alex`. The part before the colon names the builder file. */
export type KitPiece = string;

/**
 * What holds a lesson or chapter back: `flag:<name>` (a feature flag, resolved by the Console once the
 * flag is on) or `marker:<name>` (a merged-PR marker in `blocked-markers`, removed when the work lands).
 * A blocked chapter is skipped by the reducer and left out of the chapter count.
 */
export type BlockedUntil = `flag:${string}` | `marker:${string}`;

/** A value read at run time: a kit piece, the launch context, an item the lesson marked earlier, a param of the page the learner is on, or the learner's own id. */
export type Ref =
  | { kit: string }
  | { context: string }
  | { made: string }
  | { param: string }
  | { me: 'userId' };

/** The real state that ticks a step (plan 1.4). `next` is only for `point` steps. */
export type Check =
  | { route: string; params?: Record<string, string | Ref> }
  | { clicked: TargetId }
  | {
      field: TargetId;
      equals?: string;
      matches?: string;
      /** A radio group whose picked value is this ref (a tile's id), so another learner's tile never ticks it. */
      picks?: Ref;
      filled?: true;
      checked?: boolean;
    }
  /**
   * `wizardStep` is 1-based and counts every step the wizard rail shows, skipped ones included. The
   * narrow step picker numbers without skipped steps, and reads as no wizard while it is closed.
   */
  | { open: 'dialog' | 'sheet' | 'menu'; target?: TargetId; wizardStep?: number }
  | {
      entity: EntityKind;
      where: Record<string, string | number | boolean | null | Ref>;
      min?: number;
      mark?: string;
      /** Only rows whose time field (ms) is not before the lesson's start; a resume starts from the saved stamp, else from now. */
      since?: string;
    }
  | { all: Check[] }
  | { any: Check[] }
  | { next: true };

/** Where the control sits (curriculum §0). */
export type StepPlace =
  | 'page'
  | 'wizard'
  | 'wdialog'
  | 'dialog'
  | 'sheet'
  | 'menu'
  | 'overlay'
  | 'outside';

export interface LessonStep {
  kind: TourStepKind;
  /** 2 to 4 words. */
  title: string;
  /** One sentence; the control in the UI's own label, imported from `src/shared/copy/*`. */
  body: string;
  target: TargetId;
  in?: StepPlace;
  check?: Check;
  hint?: string;
}

export interface LessonChapter {
  title: string;
  /** What the person has when the chapter ends. */
  result: string;
  minutes: number;
  /** Held back until this resolves; the lesson's other chapters still run. */
  blockedUntil?: BlockedUntil;
  /** Kit pieces made the first time this chapter needs them. */
  needs?: readonly KitPiece[];
  steps: readonly LessonStep[];
}

/** What a person must hold to run a lesson: capabilities and plan features, never role names. */
export interface LessonNeeds {
  caps: readonly OrgCapability[];
  /** Plan entitlement keys: a flag must be on, a limit above zero. */
  features?: readonly EntitlementKey[];
}

export interface LessonDefinition {
  /** The folder's name; also the id stored for a person's progress. */
  id: string;
  /** Raise it to offer changed content again; progress resumes at the start of the same chapter. */
  version: number;
  title: string;
  /** The area it teaches, for the All lessons list. */
  area: string;
  /** The sum of the chapters' minutes. */
  minutes: number;
  scope: 'org' | 'platform';
  /** The paths it belongs to (`paths.ts`). */
  paths: readonly string[];
  /** Console routes it teaches, for the page chip. */
  routes: readonly string[];
  needs: LessonNeeds;
  /** The server refuses to start it outside Test mode (no kit piece to prove it, e.g. an invitation). */
  testOnly?: true;
  /** Context keys the lesson cannot run without; it is not offered from the menu, only from its page. */
  requiresContext?: readonly string[];
  /** The whole lesson is hidden from paths and chips but still linted. */
  blockedUntil?: BlockedUntil;
  chapters: readonly LessonChapter[];
}

/** Identity helper: types a lesson file's export. */
export function defineLesson(lesson: LessonDefinition): LessonDefinition {
  return lesson;
}

/** One chapter in the generated index. */
export interface LessonChapterMeta {
  title: string;
  minutes: number;
  steps: number;
  blockedUntil?: BlockedUntil;
}

/** What the index keeps of a lesson, as literals the Worker can import. */
export interface LessonMeta {
  id: string;
  kind: 'lesson';
  version: number;
  title: string;
  area: string;
  minutes: number;
  scope: 'org' | 'platform';
  paths: readonly string[];
  routes: readonly string[];
  needs: LessonNeeds;
  testOnly?: true;
  requiresContext?: readonly string[];
  blockedUntil?: BlockedUntil;
  chapters: readonly LessonChapterMeta[];
}
