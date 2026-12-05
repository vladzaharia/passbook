/** Words of the pass assistant's create flow (admin). Terse: labels and one-line states. */
export const AI_UI = {
  entry: 'Describe it',
  title: 'Describe it',
  steps: { describe: 'Describe', build: 'Build', review: 'Review' },
  heading: 'Describe the pass',
  placeholder: 'A free-drink coupon',
  addImage: 'Add logo or photo',
  create: 'Create pass',
  needText: 'Describe the pass.',
  suggestions: [
    'Concert ticket with seat and gate',
    'Monthly gym membership',
    '10-visit punch card',
    'Free-drink coupon',
    'Staff badge with photo',
    'Hotel stay with room and dates',
  ],
  blueprint: 'Start from blueprint',
  upgrade: 'Upgrade',
  building: 'Building your pass',
  stop: 'Stop',
  preview: 'Preview',
  phases: {
    reading: 'Reading',
    choosing: 'Choosing a blueprint',
    drafting: 'Drafting',
    checking: 'Checking',
    making: 'Making a Test pass',
    ready: 'Ready',
  },
  stopTitle: 'Stop this run?',
  stopBody: 'Credits used so far are charged. Nothing is saved.',
  keepBuilding: 'Keep building',
  stopRun: 'Stop run',
  ready: 'Check and use',
  creditsUsed: (n: number, left: number | null, limit: number | null) =>
    `${n} ${n === 1 ? 'credit' : 'credits'} used${left === null ? '' : `, ${left} left${limit === null ? '' : ` of ${limit}`}`}.`,
  bands: { template: 'Template', fields: 'Contents' },
  undo: 'Undo',
  examples: 'Examples',
  creditsShort: (n: number) => `${n} ${n === 1 ? 'credit' : 'credits'}`,
  madeInTest: 'Made in Test. Release opens it.',
  openTestPass: 'Open Test pass',
  release: 'Release',
  startOver: 'Start over',
  startOverTitle: 'Start over?',
  startOverBody: 'Deletes this template and its Test pass. Credits used are not refunded.',
  keepIt: 'Keep it',
  useThis: 'Use this',
  front: 'Front',
  back: 'Back',
  failed: { title: "Couldn't make the pass", body: 'Nothing was saved. No credits used.' },
  tryAgain: 'Try again',
  editDescription: 'Edit description',
  refused: { title: "Can't make that pass", body: 'Describe a pass or event. No credits used.' },
  killed: { title: 'Run stopped', body: 'PassBook paused the assistant. No credits used.' },
  capped: { title: 'Stopped at its limit' },
  stopped: { title: 'Stopped' },
  question: { title: 'Asks a question' },
  links: {
    title: 'Add these links?',
    line: 'Not in your description.',
    add: 'Add these links',
    label: 'Links to add',
  },
  linksMessage: 'Add these links:',
  nothingSaved: 'Nothing was saved.',
  loadFailed: 'Could not load the assistant',
} as const;

export const aiAbout = (n: number) => `About ${n} credits`;
export const aiLeft = (n: number) => `${n} left`;
export const aiUsed = (n: number) => `${n} credits used`;
export const aiOutOfCredits = (date: string) => `Out of credits until ${date}.`;
export const aiLow = (n: number, date: string) => `${n} credits left until ${date}.`;
export const aiPaused = (date: string) => `Assistant is paused until ${date}.`;
export const aiCapped = (n: number) => `It used ${n} credits and didn't finish. Nothing was saved.`;
export const aiStoppedBody = (n: number) => `${n} credits used. Nothing was saved.`;
/** Credits a create run is expected to cost (design 03, charging). */
export const AI_ABOUT_CREATE = 15;
/** The follow-up that confirms held links: they become the member's own words. */
export const aiLinksReply = (links: readonly string[]) =>
  `${AI_UI.linksMessage}\n${links.join('\n')}`;

/** Credits a change run is expected to cost (design 03, charging). */
export const AI_ABOUT_CHANGE = 5;

/** Words of the "Change it" sheet on a template. */
export const AI_CHANGE = {
  entry: 'Change it',
  title: 'Change it',
  tabs: { change: 'Change', history: 'History' },
  label: 'What to change',
  placeholder: 'Make it navy and add a member number',
  chips: ['Change colours', 'Add a field', 'More stamps'],
  change: 'Change',
  changing: 'Changing your pass',
  phases: { reading: 'Reading', drafting: 'Drafting', checking: 'Checking', ready: 'Ready' },
  before: 'Before',
  after: 'After',
  changes: 'Changes',
  apply: 'Apply',
  discard: 'Discard',
  applied: 'Change applied',
  failed: { title: "Couldn't change it", body: 'Nothing was changed. No credits used.' },
  stale: { title: 'The template changed', body: 'Nothing was applied. Try again.' },
  noChanges: { title: 'Nothing to change', body: 'The assistant made no changes.' },
  history: 'Versions',
  current: 'Current',
  restore: 'Restore',
  restored: (n: number) => `Restored v${n}`,
  restoreFailed: 'Could not restore',
  empty: 'No versions yet',
  restoredMark: 'Restored',
  credits: (n: number) => `${n} credits`,
  pass: {
    field: 'Field',
    stale: { title: 'The pass changed', body: 'Nothing was applied. Start over.' },
    startOver: 'Start over',
    placeholder: 'Extend by a month and add 2 stamps',
    chips: ['Extend expiry', 'Add stamps', 'Change a name'],
    testOnly: 'Change it works on Test passes.',
    notFound: 'This pass is no longer in Test',
    startFailed: 'Could not start',
    empty: 'Nothing',
  },
} as const;
