/**
 * Words for not-found, forbidden and error states. The SPA (ui/empty-state, ui/error-state,
 * ui/layout/error-pages, lib/errors) and the SSR pages (ssr/error-page, auth/pages) read the same
 * strings.
 */
const ERROR_TITLE = 'Something went wrong';
const TRY_AGAIN = 'Try again.';

export const STATE_COPY = {
  pageNotFound: 'Page not found',
  forbidden: 'You do not have access',
  /** The way out of a forbidden page: sign out, then sign in with another account. */
  switchAccount: 'Sign in as someone else',
  goToMyPasses: 'Go to My passes',
  goToOverview: 'Go to Overview',
  search: 'Search',
  /** The generic failure: a 5xx, or anything without a message of its own. */
  error: `${ERROR_TITLE}. ${TRY_AGAIN}`,
  /** The same failure as a page's h1 (SSR); Retry is the rest. */
  errorTitle: ERROR_TITLE,
  rateLimited: 'Too many requests',
  network: 'Could not reach PassBook. Check your connection.',
  /** A request that never answered. */
  timeout: 'PassBook did not answer. Try again.',
  /** A page's code did not load: offline, or a deploy replaced it. */
  pageLoadFailed: 'Could not load this page. Check your connection.',
  /** The response did not match the app's schema: a reload fetches the current app. */
  badResponse: 'Could not read the response. Reload.',
  offline: 'You are offline',
  offlineLine: 'It loads again when you are back online.',
  /** The stale-app card, also drawn from the entry chunk when the error pages did not load. */
  staleApp: 'PassBook was updated',
  staleAppLine: 'Reload to get the current version.',
  unavailable: 'Temporarily unavailable',
  retry: 'Try again',
  reload: 'Reload',
} as const;

/** "Pass not found". `label` is the entity's singular label, as shown ("Apple identity"). */
export const notFoundTitle = (label: string): string => `${label} not found`;

/** "Back to passes": the way from a missing item to its list. `plural` as shown in prose. */
export const backTo = (plural: string): string => `Back to ${plural}`;

/** The forbidden state as a sentence, for error messages. */
export const FORBIDDEN_MESSAGE = `${STATE_COPY.forbidden}.`;

/** How long a rate limit asks to wait, from its Retry-After seconds. */
export function waitLine(seconds?: number | null): string {
  if (!seconds || seconds <= 60) return 'Try again in a minute.';
  return `Try again in ${Math.ceil(seconds / 60)} minutes.`;
}
