/** The sandbox's own words in the Workbench: the switcher's Danger group and the Sandbox page. */
export const WB_SANDBOX_COPY = {
  dangerGroup: 'Danger',
  reset: 'Reset',
  startOver: 'Start over',
  deleteSandbox: 'Delete sandbox',
  limits: 'Limits',
  unlimited: 'No limit',
  limitLabels: {
    passes: 'Passes',
    templates: 'Templates',
    endpoints: 'Endpoints',
    keys: 'Keys',
  },
  name: 'Name',
  id: 'ID',
  keyBanner: {
    missing: 'Your sandbox key is out of date. Make a new one.',
    make: 'Make a key',
    shown: 'Your sandbox key is already made. Roll it for a new secret.',
    roll: 'Roll',
    done: 'Done',
    newKey: 'New sandbox key',
    failed: 'Could not make a key. Try again.',
  },
  signInAgain: 'Continue to Polaris ID',
} as const;
