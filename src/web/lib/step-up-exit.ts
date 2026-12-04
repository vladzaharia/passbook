import { safeNext } from './redirect.ts';

const DEFAULT_START = '/auth/oidc/start?prompt=login&max_age=0';
// Where a step-up may start. Add `/auth/sso/<org>/start` here when org sign-in can step up.
const START_PATHS = [/^\/auth\/oidc\/start$/, /^\/auth\/breakglass$/];

/** The server's sign-in URL as a same-origin `path?query`, or null unless its path is an allowed start. */
export function allowedStartUrl(signInUrl: string | undefined): string | null {
  if (!signInUrl?.startsWith('/') || signInUrl.startsWith('//') || signInUrl.includes('\\')) {
    return null;
  }
  // Raw, undecoded: an escaped or dotted path is never one of ours.
  const rawPath = signInUrl.split(/[?#]/, 1)[0] ?? '';
  if (rawPath.includes('%') || !START_PATHS.some((p) => p.test(rawPath))) return null;
  const url = new URL(signInUrl, 'http://step-up.invalid');
  if (url.origin !== 'http://step-up.invalid' || url.pathname !== rawPath) return null;
  return `${url.pathname}${url.search}`;
}

/** The sign-in URL, returning to `here` instead of the surface it guessed. Not an allowed start: the default. */
export function stepUpHref(signInUrl: string | undefined, here: string): string {
  const url = new URL(allowedStartUrl(signInUrl) ?? DEFAULT_START, 'http://step-up.invalid');
  // The server's same-person check rides on a fresh sign-in: never leave max_age off.
  if (url.pathname === '/auth/oidc/start') url.searchParams.set('max_age', '0');
  url.searchParams.set('next', safeNext(here, '/'));
  return `${url.pathname}${url.search}`;
}

/** The one place the page leaves for Polaris ID (a seam for tests: jsdom cannot stub `location`). */
export const stepUpExit = {
  go: (href: string) => window.location.assign(href),
};
