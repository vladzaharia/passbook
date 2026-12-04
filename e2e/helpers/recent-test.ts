import { test as base } from '@playwright/test';
import { recentAdminState } from './api.ts';

/** `test` whose pages sign in as the recent admin session, for specs whose UI calls routes that need a recent sign-in. */
export const test = base.extend({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixture's needs from this pattern.
  storageState: async ({}, use) => {
    await use(await recentAdminState());
  },
});
