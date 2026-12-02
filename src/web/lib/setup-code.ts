/** Setup card QR route (BO13 builds the page). The code rides in the URL fragment, which no request carries. */
export const SETUP_ROUTE_PATH = '/account/badges/setup';
/** Name of the fragment value, used by the logger redaction and tests. */
export const SETUP_FRAGMENT_KEY = 'setupCode';

// Memory only: never storage, router state, query keys or a URL.
let held: string | null = null;

/** Moves the setup route's fragment into memory and removes it from the address bar. Call before the router starts. */
export function captureSetupFragment(win: Pick<Window, 'location' | 'history'> = window): void {
  const { pathname, search, hash } = win.location;
  if (pathname !== SETUP_ROUTE_PATH || hash.length <= 1) return;
  const raw = hash.slice(1);
  try {
    held = decodeURIComponent(raw);
  } catch {
    held = raw; // a malformed escape is still the typed code
  }
  win.history.replaceState(win.history.state, '', `${pathname}${search}`);
}

/** The held code, once. A second call returns null. */
export function takeSetupCode(): string | null {
  const code = held;
  held = null;
  return code;
}
