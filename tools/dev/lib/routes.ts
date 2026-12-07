// Route lists for tools/dev/visual-sweep.ts: loading, placeholder resolution, output file names.
import { readFileSync } from 'node:fs';

/** `member`: a signed-in non-platform-admin (the demo reviewer), for denied states. */
export type Role = 'platform' | 'org' | 'member' | 'holder' | 'anon';
export type Route = {
  role: Role;
  path: string;
  name: string;
  waitFor?: string;
  /** Selector clicked once the page has loaded (a mode toggle, a tab); a list is clicked in order. */
  click?: string | string[];
  /** Viewports for this route instead of the requested ones; `--viewports` still narrows them. */
  viewports?: ViewportName[];
  /** Placeholder that holds the org the console filters to for this route, instead of `{orgId}`. */
  filterOrg?: string;
  /** API calls answered by the sweep instead of the server: `path` is a request path prefix (`/api/v1/passes`); the first match wins. For empty and failed states. */
  mock?: { path: string; status?: number; body?: unknown; headers?: Record<string, string> }[];
  /** `touch`: a phone or tablet user agent with touch, sized by the viewport. */
  device?: 'touch';
};

import { VIEWPORTS as REAL_DEVICES } from '../../visual/viewports.ts';

/** Sweep names stay as aliases of real devices (tools/visual/viewports.ts). */
const ALIASES = {
  desktop: 'console-1440x900',
  tablet: 'ipad-820x1180',
  mobile: 'iphone-14-390x844',
  tabletLandscape: 'ipad-landscape-1180x820',
  tv: 'monitor-1920x1080',
} as const;
const real = (name: keyof typeof ALIASES) => {
  const d = REAL_DEVICES.find((v) => v.id === ALIASES[name]);
  if (!d) throw new Error(`Unknown viewport ${ALIASES[name]}`);
  return d;
};
const size = (name: keyof typeof ALIASES) => ({
  width: real(name).width,
  height: real(name).height,
});

export const VIEWPORTS = {
  desktop: size('desktop'),
  tablet: size('tablet'),
  mobile: size('mobile'),
};
/** Sizes a route can ask for beyond the default three (scanner tablets in landscape, a TV). */
export const EXTRA_VIEWPORTS = {
  tabletLandscape: size('tabletLandscape'),
  tv: size('tv'),
};
export const SIZES = { ...VIEWPORTS, ...EXTRA_VIEWPORTS };
export type ViewportName = keyof typeof SIZES;
export const DEFAULT_VIEWPORTS = Object.keys(VIEWPORTS) as ViewportName[];
export const ALL_VIEWPORTS = Object.keys(SIZES) as ViewportName[];
/** The real device pixel ratio of each viewport. */
export const SCALES = Object.fromEntries(
  (Object.keys(ALIASES) as ViewportName[]).map((n) => [n, real(n).dpr]),
) as Record<ViewportName, number>;

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPAD_UA =
  'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** Phone and tablet are emulated as real devices (UA, touch), so device-led layouts show. */
export const DEVICES: Record<
  ViewportName,
  { userAgent?: string; isMobile?: boolean; hasTouch?: boolean; deviceScaleFactor: number }
> = {
  desktop: { deviceScaleFactor: SCALES.desktop },
  tablet: { userAgent: IPAD_UA, isMobile: true, hasTouch: true, deviceScaleFactor: SCALES.tablet },
  tabletLandscape: {
    userAgent: IPAD_UA,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: SCALES.tabletLandscape,
  },
  tv: { deviceScaleFactor: SCALES.tv },
  mobile: {
    userAgent: IPHONE_UA,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: SCALES.mobile,
  },
};
export type Theme = 'light' | 'dark';

const ROLES: readonly string[] = ['platform', 'org', 'member', 'holder', 'anon'];

export function parseRoutes(json: string, source = 'route list'): Route[] {
  const raw: unknown = JSON.parse(json);
  if (!Array.isArray(raw)) throw new Error(`${source}: expected an array.`);
  return raw.map((item, i) => {
    const r = item as Partial<Route>;
    if (!r.role || !ROLES.includes(r.role) || !r.path?.startsWith('/') || !r.name) {
      throw new Error(
        `${source}[${i}]: needs role (${ROLES.join('|')}), path starting with /, name.`,
      );
    }
    const c: unknown = r.click;
    const ok = (x: unknown) => typeof x === 'string' && x !== '';
    if (c !== undefined && !(ok(c) || (Array.isArray(c) && c.length > 0 && c.every(ok)))) {
      throw new Error(
        `${source}[${i}] (${r.path}): click must be a non-empty string or list of them.`,
      );
    }
    const badMock = (Array.isArray(r.mock) ? r.mock : []).find(
      (m) => typeof m?.path !== 'string' || !m.path.startsWith('/'),
    );
    if (
      r.mock !== undefined &&
      (!Array.isArray(r.mock) || badMock !== undefined || r.mock.length === 0)
    )
      throw new Error(
        `${source}[${i}] (${r.path}): mock needs a list of { path, status?, body? }.`,
      );
    const bad = r.viewports?.find((v) => !ALL_VIEWPORTS.includes(v));
    if (bad) throw new Error(`${source}[${i}]: unknown viewport "${bad}".`);
    return r as Route;
  });
}

/** The scanning run also covers the unpaired screens, which live in scanner.json. */
export function withCompanions(files: string[]): string[] {
  const has = (n: string) => files.some((f) => f.endsWith(`/${n}`) || f === n);
  if (!has('scanning.json') || has('scanner.json')) return files;
  const at = files.findIndex((f) => f.endsWith('scanning.json'));
  const f = files[at] as string;
  return [...files, f.replace(/scanning\.json$/, 'scanner.json')];
}

export const loadRoutes = (file: string): Route[] => parseRoutes(readFileSync(file, 'utf8'), file);

const PLACEHOLDER = /\{([A-Za-z]+)\}/g;

export const placeholdersOf = (path: string): string[] =>
  [...path.matchAll(PLACEHOLDER)].map((m) => m[1] as string);

/** Fills `{key}` from `values`; undefined when any key is missing (the route is skipped). */
export function fillPath(
  path: string,
  values: Record<string, string | undefined>,
): string | undefined {
  let missing = false;
  const out = path.replace(PLACEHOLDER, (_, key: string) => {
    const value = values[key];
    if (!value) missing = true;
    return value ? encodeURIComponent(value) : '';
  });
  return missing ? undefined : out;
}

/** Safe file stem: `<name>-<viewport>-<theme>`. */
export function shotName(name: string, viewport: string, theme: string): string {
  const safe =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'page';
  return `${safe}-${viewport}-${theme}.png`;
}

/** `--only` keeps routes whose name contains any comma-separated substring; `=name` matches a whole name. */
export function filterRoutes(routes: Route[], only?: string): Route[] {
  if (!only) return routes;
  const parts = only.split(',').map((s) => s.trim().toLowerCase());
  return routes.filter((r) =>
    parts.some((p) =>
      p.startsWith('=') ? r.name.toLowerCase() === p.slice(1) : r.name.toLowerCase().includes(p),
    ),
  );
}
