/** Words Rehearsal, the Console lesson layer, shows: its name, the sample lesson and the lesson panel (ui/lesson/*). A lesson's own words live in its folder. */
export const REHEARSAL_COPY = {
  name: 'Rehearsal',
  sample: {
    title: 'Rehearsal sample',
    area: 'Rehearsal',
    chapter: 'Find the button',
    result: 'The Rehearsal menu is open.',
    point: 'The button',
    pointBody: 'Rehearsal lessons start from this button.',
    open: 'Open it',
    openBody: 'Press the button in the account menu.',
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
  wrongTurn: 'You left the lesson screen',
  backToLesson: 'Back to the lesson',
  blocked: 'Not available here',
  nextChapter: 'Next chapter',
  finished: 'Lesson done',
  made: 'Made',
  keep: 'Keep',
  discard: 'Discard',
} as const;

/** Screen-reader words for a chapter marker's state. */
export const CHAPTER_STATE = {
  done: 'done',
  current: 'current',
  todo: 'to do',
  skipped: 'skipped',
} as const;

export const stepOf = (n: number, m: number) => `Step ${n} of ${m}`;
export const chaptersDone = (n: number, m: number) => `${n} of ${m} chapters done`;
export const chapterOf = (n: number, m: number) => `Chapter ${n} of ${m}`;
export const nextLesson = (title: string) => `Next: ${title}`;
