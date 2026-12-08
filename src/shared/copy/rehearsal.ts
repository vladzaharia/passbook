/** Words Rehearsal, the Console lesson layer, shows: its name, the sample lesson and the lesson panel (ui/lesson/*). A lesson's own words live in its folder. */
export const REHEARSAL_COPY = {
  name: 'Rehearsal',
  sample: {
    title: 'Rehearsal sample',
    area: 'Rehearsal',
    chapter: 'Find the button',
    result: 'You found the Rehearsal button.',
    point: 'The button',
    pointBody: 'Rehearsal lessons start from this button.',
    open: 'Open it',
    openBody: 'Press Rehearsal in the top bar, or in the account menu on a phone.',
  },
  panel: 'Lesson',
  chapters: 'Chapters',
  showMe: 'Show me',
  hint: 'Hint',
  hideHint: 'Hide hint',
  skipStep: 'Skip step',
  next: 'Next',
  pause: 'Pause',
  resume: 'Resume',
  collapse: 'Collapse',
  expand: 'Expand',
  paused: 'Paused',
  seeking: 'Looking for it',
  stepDone: 'Done',
  stepFailed: 'Not saved',
  wrongTurn: 'You left the lesson screen',
  backToLesson: 'Back to the lesson',
  blocked: 'Not available here',
  nextChapter: 'Next chapter',
  finished: 'Lesson done',
  made: 'Made',
  keep: 'Keep',
  discard: 'Discard',
  endLesson: 'End lesson',
  menuContinue: 'Continue',
  menuThisPage: 'This page',
  menuAll: 'All lessons',
  menuTours: 'Tours',
  lessonButton: 'Rehearse',
  startFailed: 'Could not start the lesson',
  testOnlyStopped: 'This lesson works in Test. Switch back to Test to restart it.',
  kitFailed: 'Could not set up the practice items',
  markFailed: 'Could not save that step. Try again',
  keepFailed: 'Could not keep the items',
  discardFailed: 'Could not discard the items',
  someStayed: 'Some items stayed',
} as const;

/** Screen-reader words for a chapter marker's state. */
export const CHAPTER_STATE = {
  done: 'done',
  current: 'current',
  todo: 'to do',
  skipped: 'skipped',
} as const;

export const stepOf = (n: number, m: number) => `Step ${n} of ${m}`;
export const chaptersDone = (n: number, m: number) =>
  `${n} of ${m} ${m === 1 ? 'chapter' : 'chapters'} done`;
export const kept = (n: number) => (n === 1 ? 'Kept 1 item' : `Kept ${n} items`);
export const discarded = (n: number) => (n === 1 ? 'Discarded 1 item' : `Discarded ${n} items`);
export const couldNotRemove = (n: number) => `${n} could not be removed`;
export const chapterOf = (n: number, m: number) => `Chapter ${n} of ${m}`;
export const nextLesson = (title: string) => `Next: ${title}`;
