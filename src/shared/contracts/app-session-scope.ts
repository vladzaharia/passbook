/**
 * What a session made by the native app (`client: 'app'`) may call, held as data. Deny by default:
 * a route not listed here is refused with 403 `APP_SESSION_SCOPE` (`platform/app-session-scope.ts`).
 * A stolen or shared staff phone is the scanner and its admin scanning area, not the console.
 * Entries are route templates, as the router matched them, like `CLI_ROUTES` for CLI tokens.
 * `app-session-inventory.test.ts` fails on any registered route this file does not classify.
 */

/** Allowed for an app session. Every route here also keeps its own role, scope and step-up checks. */
export const APP_ALLOWED_ROUTES: readonly string[] = [
  // Session and sign-out.
  'GET /api/v1/session',
  'POST /auth/logout',
  // Own profile: the sign-ins on this account. No email changes (account takeover), no passes, no tags.
  'GET /api/v1/me/emails',
  'GET /api/v1/me/sessions',
  'DELETE /api/v1/me/sessions/:id',
  'POST /api/v1/me/sessions/revoke-all',
  // What the scanning pages load on start.
  'GET /api/v1/orgs/memberships/me',
  'GET /api/v1/orgs/:id',
  'GET /api/v1/orgs/:id/workspace',
  'GET /api/v1/orgs/:id/entitlements',
  'GET /api/v1/orgs/:id/branding/:slot/:scale',
  'GET /api/v1/settings',
  'GET /api/v1/templates',
  'GET /api/v1/templates/eligible',
  'GET /api/v1/templates/:id',
  // Tags. Key sets are key material: they can be read, never changed.
  'GET /api/v1/nfc/keysets',
  'GET /api/v1/nfc/scanners',
  'GET /api/v1/nfc/tag-types',
  'GET /api/v1/nfc/tags',
  'GET /api/v1/nfc/tags/:id',
  'GET /api/v1/nfc/tags/:id/history',
  'PATCH /api/v1/nfc/tags/:id',
  'POST /api/v1/nfc/tags/:id/lost',
  'POST /api/v1/nfc/tags/:id/restore',
  'POST /api/v1/nfc/tags/:id/retire',
  'GET /api/v1/nfc/users/:userId/tags',
  'GET /api/v1/nfc/passes/:passId/tags',
  'POST /api/v1/nfc/passes/:passId/tags',
  'POST /api/v1/nfc/passes/:passId/tags/assign',
  'POST /api/v1/nfc/passes/:passId/enrollments',
  'GET /api/v1/nfc/passes/:passId/enrollments/:id',
  'DELETE /api/v1/nfc/passes/:passId/enrollments/:id',
  'PATCH /api/v1/nfc/bindings/:bindingId',
  'DELETE /api/v1/nfc/bindings/:bindingId',
  // The scanner and the admin scanning area, route group by route group. Left out on purpose:
  // `GET /api/v1/scans/export` (a data export) and `POST /api/v1/scanners/:id/token` (mints a device token).
  // scan (65)
  'POST /api/v1/scan/actions',
  'GET /api/v1/scan/activity',
  'GET /api/v1/scan/approvers',
  'POST /api/v1/scan/batch',
  'GET /api/v1/scan/branding/logo',
  'POST /api/v1/scan/device',
  'GET /api/v1/scan/devices',
  'POST /api/v1/scan/devices/:id/pause',
  'POST /api/v1/scan/devices/:id/resume',
  'POST /api/v1/scan/devices/:id/sign-out',
  'PUT /api/v1/scan/draft',
  'DELETE /api/v1/scan/draft',
  'GET /api/v1/scan/help',
  'POST /api/v1/scan/help',
  'GET /api/v1/scan/help/:id',
  'POST /api/v1/scan/help/:id/cancel',
  'POST /api/v1/scan/help/:id/claim',
  'POST /api/v1/scan/help/:id/release',
  'POST /api/v1/scan/help/:id/resolve',
  'GET /api/v1/scan/live',
  'GET /api/v1/scan/live/inside',
  'GET /api/v1/scan/live/passes/:passId/assets/member.png',
  'POST /api/v1/scan/lookup',
  'POST /api/v1/scan/mark-out',
  'POST /api/v1/scan/overrides',
  'POST /api/v1/scan/overrides/:scanId/note',
  'POST /api/v1/scan/pair',
  'POST /api/v1/scan/pair/preview',
  'GET /api/v1/scan/passes/:passId/assets/:name',
  'GET /api/v1/scan/passes/:passId/history',
  'GET /api/v1/scan/passes/:passId/notes',
  'POST /api/v1/scan/passes/:passId/notes',
  'PATCH /api/v1/scan/passes/:passId/notes/:noteId',
  'DELETE /api/v1/scan/passes/:passId/notes/:noteId',
  'POST /api/v1/scan/passes/:passId/photo',
  'GET /api/v1/scan/push',
  'PUT /api/v1/scan/push',
  'DELETE /api/v1/scan/push',
  'POST /api/v1/scan/resolve',
  'POST /api/v1/scan/role',
  'GET /api/v1/scan/roll-call',
  'POST /api/v1/scan/roll-call',
  'GET /api/v1/scan/roll-call/:id',
  'POST /api/v1/scan/roll-call/:id/end',
  'POST /api/v1/scan/roll-call/:id/marks',
  'GET /api/v1/scan/roster',
  'GET /api/v1/scan/scans',
  'POST /api/v1/scan/scans/:scanId/undo',
  'GET /api/v1/scan/session',
  'POST /api/v1/scan/session/open-now',
  'POST /api/v1/scan/sign-out',
  'GET /api/v1/scan/staff',
  'POST /api/v1/scan/staff',
  'DELETE /api/v1/scan/staff',
  'POST /api/v1/scan/staff/extend',
  'POST /api/v1/scan/staff/pin',
  'GET /api/v1/scan/stats',
  'GET /api/v1/scan/summary',
  'POST /api/v1/scan/tag-enrollments/:id/complete',
  'POST /api/v1/scan/tag-enrollments/:id/decline',
  'GET /api/v1/scan/tag-enrollments/pending',
  'POST /api/v1/scan/tags/bind',
  'POST /api/v1/scan/tags/bindings/:bindingId/undo',
  'POST /api/v1/scan/tags/inspect',
  'POST /api/v1/scan/unpair',
  // scan-agreements (8)
  'GET /api/v1/scan-agreements',
  'POST /api/v1/scan-agreements',
  'GET /api/v1/scan-agreements/:id',
  'PATCH /api/v1/scan-agreements/:id',
  'GET /api/v1/scan-agreements/:id/versions',
  'POST /api/v1/scan-agreements/:id/versions',
  'PATCH /api/v1/scan-agreements/:id/versions/:v',
  'POST /api/v1/scan-agreements/:id/versions/:v/publish',
  // scan-display (1)
  'GET /api/v1/scan-display/preview',
  // scan-events (8)
  'GET /api/v1/scan-events',
  'POST /api/v1/scan-events',
  'GET /api/v1/scan-events/:id',
  'PATCH /api/v1/scan-events/:id',
  'POST /api/v1/scan-events/:id/archive',
  'GET /api/v1/scan-events/:id/inside',
  'POST /api/v1/scan-events/:id/mark-out',
  'POST /api/v1/scan-events/:id/scanners',
  // scan-help (3)
  'GET /api/v1/scan-help',
  'GET /api/v1/scan-help/:id',
  'POST /api/v1/scan-help/:id/resolve',
  // scan-setups (5)
  'GET /api/v1/scan-setups',
  'POST /api/v1/scan-setups',
  'GET /api/v1/scan-setups/:id',
  'PATCH /api/v1/scan-setups/:id',
  'POST /api/v1/scan-setups/admin-session',
  // scan-staff (6)
  'GET /api/v1/scan-staff',
  'POST /api/v1/scan-staff',
  'PATCH /api/v1/scan-staff/:id',
  'POST /api/v1/scan-staff/:id/reset-pin',
  'POST /api/v1/scan-staff/:id/unlock-pin',
  'POST /api/v1/scan-staff/reset-untagged',
  // scan-zones (8)
  'GET /api/v1/scan-zones',
  'POST /api/v1/scan-zones',
  'PATCH /api/v1/scan-zones/:id',
  'POST /api/v1/scan-zones/:id/archive',
  'GET /api/v1/scan-zones/:id/inside',
  'POST /api/v1/scan-zones/:id/mark-out',
  'POST /api/v1/scan-zones/:id/restore',
  'POST /api/v1/scan-zones/visits/:id/reset',
  // scanners (11)
  'GET /api/v1/scanners',
  'POST /api/v1/scanners',
  'GET /api/v1/scanners/:id',
  'PATCH /api/v1/scanners/:id',
  'POST /api/v1/scanners/:id/mode',
  'POST /api/v1/scanners/:id/pair-here',
  'GET /api/v1/scanners/:id/pairing',
  'POST /api/v1/scanners/:id/pairing',
  'POST /api/v1/scanners/:id/revoke',
  'POST /api/v1/scanners/:id/sample-pass',
  'POST /api/v1/scanners/:id/sign-out',
  // scanning-sessions (10)
  'GET /api/v1/scanning-sessions',
  'POST /api/v1/scanning-sessions',
  'GET /api/v1/scanning-sessions/:id',
  'PATCH /api/v1/scanning-sessions/:id',
  'POST /api/v1/scanning-sessions/:id/devices',
  'PATCH /api/v1/scanning-sessions/:id/devices/:deviceId',
  'POST /api/v1/scanning-sessions/:id/hold',
  'GET /api/v1/scanning-sessions/:id/summary',
  'POST /api/v1/scanning-sessions/join',
  'POST /api/v1/scanning-sessions/setup',
  // scans (3)
  'GET /api/v1/scans',
  'GET /api/v1/scans/:id',
  'POST /api/v1/scans/:id/undo',
];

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

/**
 * Every other route group, listed so the inventory can tell "denied on purpose" from "never looked at".
 * Groups marked (?) are denied for lack of a design answer: the Manager experience may need some of them.
 */
export const APP_DENIED_GROUPS: readonly string[] = [
  ...APP_NEVER_GROUPS,
  '/api/v1/assistant',
  '/api/v1/brand', // (?)
  '/api/v1/broadcasts',
  '/api/v1/bundles',
  '/api/v1/connectors',
  '/api/v1/delivery',
  '/api/v1/docs',
  '/api/v1/events', // (?) sync log
  '/api/v1/holders', // (?)
  '/api/v1/join-links',
  '/api/v1/links',
  '/api/v1/me',
  '/api/v1/message-rules',
  '/api/v1/metrics', // (?)
  '/api/v1/nfc',
  '/api/v1/offboard',
  '/api/v1/openapi.json',
  '/api/v1/operations',
  '/api/v1/org-exports',
  '/api/v1/orgs',
  '/api/v1/pass-imports',
  '/api/v1/passes', // (?) Manager pass lookup beyond /scan/lookup
  '/api/v1/public',
  '/api/v1/request-logs',
  '/api/v1/resolve',
  '/api/v1/roll-calls', // (?)
  '/api/v1/scanners',
  '/api/v1/scans',
  '/api/v1/settings',
  '/api/v1/status', // (?)
  '/api/v1/template-reviews',
  '/api/v1/templates', // (?) the designer's writes
  '/api/v1/test-inbox',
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
  '/health',
  '/hooks',
  '/j',
  '/p',
  '/preview',
  '/scan/sw.js',
  '/sitemap.xml',
  '/t',
  '/w',
  '/wallet',
];

const ALLOWED = new Set(APP_ALLOWED_ROUTES);

/** True when the route (`METHOD /template`) is in `group` or below it. */
export const inGroup = (route: string, group: string): boolean => {
  const path = route.slice(route.indexOf(' ') + 1);
  return path === group || path.startsWith(`${group}/`);
};

/** Every matched route of the request must be allowed; no match at all is a refusal. */
export const appSessionAllows = (routes: readonly string[]): boolean =>
  routes.length > 0 && routes.every((route) => ALLOWED.has(route));
