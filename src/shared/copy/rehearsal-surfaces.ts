/** Words of Rehearsal's page, welcome, chip and in-place pieces (ui/lesson/*, rehearsal/*). */
export const REHEARSAL_PAGE = {
  title: 'Rehearsal',
  paths: 'Paths',
  lessons: 'All lessons',
  search: 'Search lessons',
  continue: 'Continue',
  start: 'Start',
  again: 'Again',
  done: 'Done',
  all: 'All',
  notDone: 'Not done',
  underTen: 'Under 10 min',
  anyNeed: 'Any role',
  noMatch: 'No lessons match',
  noLessons: 'No lessons here yet',
  clear: 'Clear filters',
  practice: 'Practice',
  discardAll: 'Discard all',
  discardTitle: 'Discard all practice items?',
  discardBody: 'Everything you made in Rehearsal is deleted.',
  discarded: 'Practice items discarded',
  discardFailed: 'Could not discard everything. Try again.',
  entry: 'Rehearsal',
  roles: 'Role',
} as const;

export const REHEARSAL_WELCOME = {
  title: 'What are you here to do?',
  lookAround: 'Just look around',
  lookAroundTime: '1 min',
  noPaths: 'No paths for your access',
  start: 'Start',
} as const;

export const REHEARSAL_CHIP = {
  label: 'Rehearsal',
  tourHeading: 'Tour',
  lessonsHeading: 'Lessons here',
  all: 'All lessons',
} as const;

/** The chip's accessible name; the visible label alone would repeat the header's Rehearsal button. */
export const chipName = (n: number) => `${REHEARSAL_CHIP.lessonsHeading}: ${n}`;

export const PRACTICE_BADGE = { label: 'Practice' } as const;

export const minutesOf = (n: number) => `${n} min`;
export const progressOf = (done: number, total: number) => `${done} of ${total}`;
export const minutesLeft = (n: number) => `${n} min left`;
export const practiceCount = (n: number) => `Practice · ${n}`;
export const startPath = (title: string) => `Start ${title}`;
export const lessonRehearse = (title: string) => `Rehearse: ${title}`;
