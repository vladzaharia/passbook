/**
 * What a session made by the native app (`client: 'app'`) may call, held as data. Deny by default:
 * a route not listed here is refused with 403 `APP_SESSION_SCOPE` (`platform/app-session-scope.ts`).
 * A stolen or shared staff phone is the scanner and its admin scanning area, not the console.
 * Entries are route templates, as the router matched them, like `CLI_ROUTES` for CLI tokens.
 * `app-session-inventory.test.ts` fails on any registered route this file does not classify.
 */
import { APP_ALLOWED_ROUTES, APP_STEP_UP_ROUTES } from './app-session-routes.ts';

export { APP_ALLOWED_ROUTES, APP_STEP_UP_ROUTES };

/**
 * Route groups an app session never reaches, whatever else changes here. The inventory test fails if an
 * allowed route sits under one of these.
 */
export const APP_NEVER_GROUPS: readonly string[] = [
  '/api/v1/platform',
  '/api/v1/api-keys',
  '/api/v1/cli',
  '/api/v1/workbench',
  '/api/v1/developer',
  '/api/v1/users',
  '/api/v1/audit',
  '/api/v1/identities',
  '/api/v1/identity-runs',
  '/api/v1/wallet-identities',
  '/api/v1/wallet-providers',
  '/api/v1/connections',
  '/api/v1/webhook-endpoints',
  '/api/v1/invitations',
  '/api/v1/catalog',
  '/scim',
  '/auth/oidc',
  '/auth/magic',
  '/auth/breakglass',
];

/** Denied one route at a time: a sibling under the same path stays unreviewed until it is named. */
export const APP_DENIED_ROUTES: readonly string[] = [
  'POST /api/v1/scanning-sessions/:id/archive',
  'POST /api/v1/scanning-sessions/:id/restore',
  // Require practice gates Live staff sign-in: Console only.
  'PUT /api/v1/scanning-sessions/:id/require-practice',
  // Staff kit PDFs are printed from the Console.
  'POST /api/v1/scanning-sessions/:id/staff-kit/door-guide',
  'POST /api/v1/scanning-sessions/:id/staff-kit/pocket-cards',
  'POST /api/v1/scanning-sessions/:id/staff-kit/lobby-card',
  // A join code lets a device into the door: a stolen staff phone must not mint, list or revoke one.
  'POST /api/v1/scanning-sessions/:id/join-codes',
  'GET /api/v1/scanning-sessions/:id/join-codes',
  'DELETE /api/v1/scanning-sessions/:id/join-codes/:codeId',
  // Linking staff to a person decides who may sign in as them: Console only.
  'PUT /api/v1/scan-staff/:id/link',
  'DELETE /api/v1/scan-staff/:id/link',
];

/**
 * Every other route group, listed so the inventory can tell "denied on purpose" from "never looked at".
 * A group with allowed routes (passes, holders, events, status, templates, roll-calls, nfc, me) is denied except
 * for those routes; a new route in it is refused until someone decides.
 */
export const APP_DENIED_GROUPS: readonly string[] = [
  ...APP_NEVER_GROUPS,
  '/api/v1/assistant',
  '/api/v1/brand',
  '/api/v1/broadcasts',
  '/api/v1/bundles',
  '/api/v1/connectors',
  '/api/v1/data-requests',
  '/api/v1/delivery',
  '/api/v1/docs',
  '/api/v1/events',
  '/api/v1/holders',
  '/api/v1/join-links',
  '/api/v1/links',
  '/api/v1/me',
  '/api/v1/message-rules',
  '/api/v1/metrics',
  '/api/v1/nfc',
  '/api/v1/offboard',
  '/api/v1/openapi.json',
  '/api/v1/operations',
  '/api/v1/org-exports',
  '/api/v1/orgs',
  '/api/v1/pass-imports',
  '/api/v1/passes',
  '/api/v1/practice',
  '/api/v1/public',
  '/api/v1/request-logs',
  '/api/v1/resolve',
  '/api/v1/roll-calls',
  '/api/v1/scan-agreements',
  // Default deny, pending the native stream's class (kiosk, scan hosts, device credential and tag program routes).
  '/api/v1/kiosk-presets',
  '/api/v1/screen-presets',
  '/api/v1/screen-settings',
  '/api/v1/screen-preview',
  '/api/v1/scan-hosts',
  '/api/v1/scan-practice',
  '/api/v1/scan',
  '/api/v1/scan/device/diagnostics',
  '/api/v1/scan/kiosk',
  '/api/v1/scan/tag-programs',
  '/api/v1/scanning-sessions/:id/devices/:deviceId/clear-pin-lock',
  '/api/v1/scanning-sessions/:id/devices/:deviceId/kiosk-status',
  '/api/v1/scanning-sessions/:id/devices/:deviceId/network',
  '/api/v1/scanning-sessions/:id/devices/:deviceId/nfc-reader/forget',
  '/api/v1/scanning-sessions/:id/devices/:deviceId/pause',
  '/api/v1/scanning-sessions/:id/devices/:deviceId/reload',
  '/api/v1/scanning-sessions/:id/devices/:deviceId/resume',
  '/api/v1/scanners',
  '/api/v1/scan-staff',
  '/api/v1/scans',
  '/api/v1/settings',
  '/api/v1/status',
  '/api/v1/template-reviews',
  '/api/v1/templates',
  '/api/v1/test-inbox',
  '/api/v1/zapier',
  '/auth',
  // Pages, wallet and holder surfaces, hooks and the site: no console data, and an app session has no use for them.
  '/',
  '/.well-known',
  '/a',
  '/access',
  '/assets',
  '/b',
  '/blueprints',
  '/brand',
  '/build',
  '/d',
  '/developers',
  '/door',
  '/features',
  '/h',
  '/health',
  '/hooks',
  '/j',
  '/p',
  '/preview',
  '/pricing',
  '/privacy',
  '/scan/sw.js',
  '/sitemap.xml',
  '/t',
  '/terms',
  '/u',
  '/w',
  '/wallet',
];

/**
 * Groups an app session may only read. A write here is refused even when listed as allowed or step-up
 * (the verdict is `deny`), and the inventory test fails on such a listing.
 */
export const APP_READ_ONLY_GROUPS: readonly string[] = ['/api/v1/scan-agreements'];

const ALLOWED = new Set(APP_ALLOWED_ROUTES);
const STEP_UP = new Set(APP_STEP_UP_ROUTES);

/** True when the route (`METHOD /template`) is in `group` or below it. */
export const inGroup = (route: string, group: string): boolean => {
  const path = route.slice(route.indexOf(' ') + 1);
  return path === group || path.startsWith(`${group}/`);
};

/** A write (anything but GET or HEAD) in a read-only group. */
export const isReadOnlyViolation = (route: string): boolean => {
  const method = route.slice(0, route.indexOf(' '));
  return (
    method !== 'GET' &&
    method !== 'HEAD' &&
    APP_READ_ONLY_GROUPS.some((group) => inGroup(route, group))
  );
};

/** Every matched route of the request must be allowed; no match at all is a refusal. */
export const appSessionAllows = (routes: readonly string[]): boolean =>
  routes.length > 0 && routes.every((route) => ALLOWED.has(route));

/**
 * `allow`, `step-up` (every matched route is allowed or step-up, at least one step-up) or `deny`. A route
 * in both lists counts as step-up; the inventory test refuses that. A write in a read-only group is `deny`.
 */
export const appSessionVerdict = (routes: readonly string[]): 'allow' | 'step-up' | 'deny' => {
  if (routes.length === 0) return 'deny';
  if (
    !routes.every(
      (route) => (ALLOWED.has(route) || STEP_UP.has(route)) && !isReadOnlyViolation(route),
    )
  )
    return 'deny';
  return routes.some((route) => STEP_UP.has(route)) ? 'step-up' : 'allow';
};
