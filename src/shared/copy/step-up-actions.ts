/** The step-up dialog's named action ("label") and its one-click retry ("retry"), per caller. */
export const STEP_UP_ACTIONS = {
  createBrand: { label: 'Creating the brand', retry: 'Create brand', failed: 'Could not create' },
  retireApple: { label: 'Retiring the Apple ID', retry: 'Retire', failed: 'Could not retire' },
  publishCatalog: { label: 'Publishing the catalog', retry: 'Publish' },
  testAlert: { label: 'Sending a test alert', retry: 'Send' },
  saveAccount: { label: 'Saving the account', retry: 'Save' },
} as const;
