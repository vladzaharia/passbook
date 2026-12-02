/** Setup card QR route (BO13 builds the page). The code rides in the URL fragment, which no request carries. */
export const SETUP_ROUTE_PATH = '/account/badges/setup';
/** Name of the fragment value, used by the logger redaction and tests. */
export const SETUP_FRAGMENT_KEY = 'setupCode';

// Memory only: never storage, router state, query keys or a URL.
let held: string | null = null;

/** 8 code characters, shown `XXXX-XXXX`; the separator is optional. */
const CODE_SHAPE = /^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$/;

const isSetupRoute = (pathname: string): boolean =>
  pathname.toLowerCase().replace(/\/+$/, '') === SETUP_ROUTE_PATH;

/** Removes any fragment on the setup route or naming the setup key, and keeps the code in memory only on the route. Call before the router starts. */
export function captureSetupFragment(win: Pick<Window, 'location' | 'history'> = window): void {
  const { pathname, search, hash } = win.location;
  if (hash.length <= 1) return;
  const params = new URLSearchParams(hash.slice(1));
  const onRoute = isSetupRoute(pathname);
  if (
    !onRoute &&
    ![...params.keys()].some((k) => k.toLowerCase() === SETUP_FRAGMENT_KEY.toLowerCase())
  )
    return;
  win.history.replaceState(win.history.state, '', `${pathname}${search}`);
  const value = onRoute
    ? (params.get(SETUP_FRAGMENT_KEY) ??
      [...params].find(([k]) => k.toLowerCase() === SETUP_FRAGMENT_KEY.toLowerCase())?.[1] ??
      null)
    : null;
  held = value !== null && CODE_SHAPE.test(value) ? value : null;
}

/** The held code, once. A second call returns null. */
export function takeSetupCode(): string | null {
  const code = held;
  held = null;
  return code;
}
