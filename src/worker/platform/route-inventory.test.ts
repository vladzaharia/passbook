import type { MiddlewareHandler } from 'hono';
import { Hono } from 'hono';
import type { RouterRoute } from 'hono/types';
import { expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/fake-auth.ts';
import { MINTABLE_PLATFORM_SCOPES } from '../../shared/contracts/api-keys.ts';
import type { SignInLevel } from '../../shared/sign-in.ts';
import { createApp } from '../app.ts';
import { isKnownGuard } from './auth.ts';
import { isPublicHandler } from './openapi.ts';
import { declareKeyAccess, enforcesKeyAccess } from './openapi-security.ts';
import { MONEY_PLATFORM_SCOPE } from './platform-key-gate.ts';
import { isPlatformKeysOwn, platformKeyOf, signInLevelOf } from './sign-in-guard.ts';

// Every route needs a decision: a guard the inventory recognises (requireCaller from `auth`,
// requireSession, requireAdmin, or a guard declaring key access), `public: true`, or a line below.
// The lists below are exact: a new route fails until it is declared, and a route that gains a
// declaration must leave its list. They may only shrink.

/** Open to anyone on purpose: a capability URL, a provider signature or a sign-in step is the route's own credential. */
const PUBLIC = [
  // The site's Request access form: same origin, honeypot and two rate limits; it stores the request and mails PassBook's inbox.
  'POST /access',
  // The site's pages and sitemap: static, public, no data.
  'GET /',
  'GET /features',
  'GET /features/',
  'GET /door',
  'GET /door/',
  'GET /blueprints',
  'GET /blueprints/',
  'GET /build',
  'GET /build/',
  'GET /pricing',
  'GET /pricing/',
  'GET /access',
  'GET /access/',
  'GET /access/sent',
  'GET /access/sent/',
  'GET /terms',
  'GET /terms/',
  'GET /terms/:date',
  'GET /terms/:date/',
  'GET /privacy',
  'GET /privacy/',
  'GET /privacy/:date',
  'GET /privacy/:date/',
  'GET /sitemap.xml',
  'GET /api/v1/session',
  'DELETE /wallet/v1/devices/:deviceId/registrations/:passTypeId/:serial',
  'GET /api/v1/docs',
  'GET /api/v1/openapi.json',
  'GET /assets/*',
  'GET /developers/*',
  // A search that found nothing: no identity is sent or kept, only a plain-words term (same origin, rate limited).
  'POST /developers/search-miss',
  'GET /preview/:token',
  'GET /preview/:token/assets/:name',
  'GET /preview/:token/art/:name',
  'GET /brand/:orgId/:file',
  'GET /brand/:orgId/:brandId/:file',
  'GET /scan/sw.js',
  'GET /auth/breakglass',
  'GET /auth/magic',
  'GET /auth/no-access',
  'GET /auth/oidc/callback',
  'GET /auth/oidc/client-metadata.json',
  'GET /auth/oidc/start',
  'GET /auth/sign-in/continue',
  // The step-up window's last page: no session read, it reports an attempt id to its opener, which re-checks the session.
  'GET /auth/step-up/done',
  'GET /b/:token',
  'GET /b/:token/:passId',
  'GET /b/:token/:passId/',
  'GET /b/save.js',
  'GET /b/sw.js',
  'GET /b/:token/:passId/assets/:name',
  'GET /b/:token/:passId/barcode',
  'GET /b/:token/:passId/code',
  'GET /b/:token/:passId/pass.pkpass',
  'GET /b/:token/:passId/wallet/:provider',
  'GET /b/:token/passes.pkpasses',
  // The bundle's one Google save link: the capability token is the credential, rate limited (RL_PUBLIC), private no-store 302.
  'GET /b/:token/wallet/google',
  // App association files: public by design, canonical host only, 404 while unconfigured.
  'GET /.well-known/apple-app-site-association',
  'GET /.well-known/assetlinks.json',
  'GET /health',
  'GET /j/:token',
  'GET /j/:token/card/:name',
  // Holder mail's unsubscribe page: the signed token is the credential; the GET only asks, the POST suppresses.
  'GET /u/:token',
  'POST /u/:token',
  'GET /p/:token',
  'GET /p/:token/',
  'GET /p/:token/assets/:name',
  'GET /p/:token/barcode',
  'GET /p/:token/code',
  'GET /p/:token/pass.pkpass',
  'POST /p/:token/pass.pkpass',
  'GET /p/:token/print',
  'GET /p/:token/print/pdf',
  'GET /p/:token/print/art/:name',
  'GET /p/:token/wallet/:provider',
  'POST /p/:token/wallet/:provider',
  'GET /p/live.js',
  'GET /p/save.js',
  'GET /p/sw.js',
  'GET /p/wallet/samsung/:offer',
  'GET /t/:slug',
  'GET /w/i/:file',
  'GET /wallet/v1/devices/:deviceId/registrations/:passTypeId',
  'GET /wallet/v1/passes/:passTypeId/:serial',
  'GET /wallet/v1/samsung/cards/:cardId/:refId',
  'POST /auth/breakglass',
  'POST /auth/logout',
  'POST /auth/magic/consume',
  'POST /auth/magic/request',
  'POST /auth/magic/resend',
  'POST /auth/sign-in',
  'POST /hooks/billing/:provider',
  'POST /hooks/connections/:id',
  // The vendor sends the browser back: the handler reads the session cookie, binds the one-time state to that session and re-checks integrations:manage.
  'GET /hooks/oauth/:type/callback',
  // Polaris ID's SCIM push: a bearer token (a hashed idp_scim_tokens row, or SCIM_BEARER_TOKEN while none is active; constant-time compare) is the credential (modules/idp/scim-auth.ts).
  'DELETE /scim/v2/Groups/:id',
  'DELETE /scim/v2/Users/:id',
  'GET /scim/v2/Groups',
  'GET /scim/v2/Groups/:id',
  'GET /scim/v2/Users',
  'GET /scim/v2/Users/:id',
  'POST /scim/v2/Groups',
  'POST /scim/v2/Users',
  'PUT /scim/v2/Groups/:id',
  'PUT /scim/v2/Users/:id',
  // An organization's directory push (modules/org-scim/auth.ts): its own bearer token, a hashed and sealed org_scim_tokens row, is the credential; Live mode and the members.sync entitlement are checked per call.
  'DELETE /scim/orgs/:id/v2/Groups/:rid',
  'DELETE /scim/orgs/:id/v2/Users/:rid',
  'GET /scim/orgs/:id/v2/Groups',
  'GET /scim/orgs/:id/v2/Groups/:rid',
  'GET /scim/orgs/:id/v2/Users',
  'GET /scim/orgs/:id/v2/Users/:rid',
  'PATCH /scim/orgs/:id/v2/Groups/:rid',
  'PATCH /scim/orgs/:id/v2/Users/:rid',
  'POST /scim/orgs/:id/v2/Groups',
  'POST /scim/orgs/:id/v2/Users',
  'PUT /scim/orgs/:id/v2/Groups/:rid',
  'PUT /scim/orgs/:id/v2/Users/:rid',
  'POST /j/:token',
  'POST /p/:token/print',
  'POST /p/:token/print/drawn',
  'POST /p/:token/print/reprint',
  'POST /p/:token/print/void',
  'POST /p/:token/resend',
  'POST /p/:token/sign-in',
  'POST /wallet/v1/devices/:deviceId/registrations/:passTypeId/:serial',
  'POST /wallet/v1/google/:accountId',
  'POST /wallet/v1/log',
  'POST /wallet/v1/passes/:passTypeId/:serial/personalize',
  'POST /wallet/v1/samsung/cards/:cardId/:refId',
];

/** Scanner principal or pairing code, checked by modules/scan/guard*.ts. */
const SCANNER = [
  'DELETE /api/v1/scan/draft',
  'DELETE /api/v1/scan/passes/:passId/notes/:noteId',
  'DELETE /api/v1/scan/push',
  'DELETE /api/v1/scan/staff',
  'GET /api/v1/scan/accepted-passes',
  'GET /api/v1/scan/accepted-passes/:templateId/assets/:name',
  'GET /api/v1/scan/activity',
  'GET /api/v1/scan/approvers',
  'GET /api/v1/scan/branding/logo',
  'GET /api/v1/scan/device/type',
  'GET /api/v1/scan/devices',
  'GET /api/v1/scan/help',
  'GET /api/v1/scan/practice/progress',
  'GET /api/v1/scan/practice-kit/codes',
  'GET /api/v1/scan/push',
  'GET /api/v1/scan/help/:id',
  'GET /api/v1/scan/live',
  'GET /api/v1/scan/live/inside',
  'GET /api/v1/scan/live/passes/:passId/assets/member.png',
  'GET /api/v1/scan/passes/:passId/assets/:name',
  'GET /api/v1/scan/passes/:passId/history',
  'GET /api/v1/scan/passes/:passId/notes',
  'GET /api/v1/scan/roll-call',
  'GET /api/v1/scan/roll-call/:id',
  'GET /api/v1/scan/roster',
  'GET /api/v1/scan/scans',
  'GET /api/v1/scan/session',
  'GET /api/v1/scan/staff',
  'GET /api/v1/scan/stats',
  // Kiosk screens: the kiosk scanner's own token (requireScanActor), like the rest of /scan.
  'GET /api/v1/scan/kiosk/config',
  'GET /api/v1/scan/kiosk/live',
  'GET /api/v1/scan/kiosk/roster',
  'GET /api/v1/scan/kiosk/hosts',
  'GET /api/v1/scan/summary',
  'GET /api/v1/scan/tags/writes/:id/hold',
  'GET /api/v1/scan/tag-enrollments/pending',
  'GET /api/v1/scan/tag-jobs/current',
  'POST /api/v1/scan',
  'POST /api/v1/scan/actions',
  // Scanner guard and per-visit authority at the service boundary.
  'GET /api/v1/scan/parties/included',
  'POST /api/v1/scan/parties/included/visit',
  'POST /api/v1/scan/parties',
  'POST /api/v1/scan/parties/review',
  'POST /api/v1/scan/presentations',
  'POST /api/v1/scan/presentations/cancel',
  'POST /api/v1/scan/presentations/intent',
  'POST /api/v1/scan/presentations/redeem',
  'POST /api/v1/scan/presentations/shared',
  'POST /api/v1/scan/presentations/status',
  'POST /api/v1/scan/profile-checks',
  'POST /api/v1/scan/profile-checks/:id/outcome',
  'POST /api/v1/scan/profile-checks/:id/customer',
  'POST /api/v1/scan/profile-checks/:id/view',
  'POST /api/v1/scan/profile-checks/:id/referral',
  'POST /api/v1/scan/profile-referrals/cancel',
  'POST /api/v1/scan/profile-referrals/exchange',
  'POST /api/v1/scan/profile-desk/cancel',
  'POST /api/v1/scan/profile-desk/card-only/outcome',
  'POST /api/v1/scan/profile-desk/card-only/preview',
  'POST /api/v1/scan/profile-desk/card-only/save',
  'POST /api/v1/scan/profile-desk/card-only/view',
  'POST /api/v1/scan/profile-desk/challenge',
  'POST /api/v1/scan/profile-desk/challenge/cancel',
  'POST /api/v1/scan/profile-desk/open',
  'POST /api/v1/scan/profile-desk/receipt',
  'POST /api/v1/scan/profile-desk/reset-cancel',
  'POST /api/v1/scan/profile-desk/reset-outcome',
  'POST /api/v1/scan/profile-desk/reset-target',
  'POST /api/v1/scan/profile-desk/reset-view',
  'POST /api/v1/scan/profile-desk/resolve',
  'POST /api/v1/scan/unit-allocations',
  'POST /api/v1/scan/unit-allocations/close',
  'POST /api/v1/scan/batch',
  'POST /api/v1/scan/device',
  'POST /api/v1/scan/kiosk/batch',
  'POST /api/v1/scan/kiosk/code',
  'POST /api/v1/scan/live/beat',
  'POST /api/v1/scan/kiosk/handoff/:id/revoke',
  'POST /api/v1/scan/kiosk/confirm',
  'POST /api/v1/scan/kiosk/walk-in',
  'POST /api/v1/scan/kiosk/heartbeat',
  'POST /api/v1/scan/kiosk/approve',
  'POST /api/v1/scan/kiosk/approve/pin',
  'POST /api/v1/scan/kiosk/lookup',
  'POST /api/v1/scan/kiosk/staff/admit',
  'POST /api/v1/scan/kiosk/staff/exit',
  'POST /api/v1/scan/kiosk/staff/lookup',
  'POST /api/v1/scan/kiosk/staff/pause',
  'POST /api/v1/scan/kiosk/staff/profile-attempt/action',
  'POST /api/v1/scan/kiosk/staff/profile-desk/admit',
  'POST /api/v1/scan/kiosk/staff/profile-desk/cancel',
  'POST /api/v1/scan/kiosk/staff/profile-desk/card-only/outcome',
  'POST /api/v1/scan/kiosk/staff/profile-desk/card-only/preview',
  'POST /api/v1/scan/kiosk/staff/profile-desk/card-only/save',
  'POST /api/v1/scan/kiosk/staff/profile-desk/card-only/view',
  'POST /api/v1/scan/kiosk/staff/profile-desk/challenge',
  'POST /api/v1/scan/kiosk/staff/profile-desk/challenge/cancel',
  'POST /api/v1/scan/kiosk/staff/profile-desk/open',
  'POST /api/v1/scan/kiosk/staff/profile-desk/resolve',
  'POST /api/v1/scan/kiosk/staff/profile-presentations',
  'POST /api/v1/scan/kiosk/staff/profile-presentations/cancel',
  'POST /api/v1/scan/kiosk/staff/profile-presentations/intent',
  'POST /api/v1/scan/kiosk/staff/profile-presentations/status',
  'POST /api/v1/scan/kiosk/staff/resume',
  'POST /api/v1/scan/device/diagnostics',
  'POST /api/v1/scan/identify',
  'POST /api/v1/scan/lookup',
  'POST /api/v1/scan/mark-out',
  'POST /api/v1/scan/notes/sync',
  'POST /api/v1/scan/overrides',
  'POST /api/v1/scan/overrides/:scanId/note',
  'POST /api/v1/scan/pair',
  'POST /api/v1/scan/practice-kit/reset',
  'POST /api/v1/scan/practice-kit/sync',
  'PATCH /api/v1/scan/passes/:passId/notes/:noteId',
  'POST /api/v1/scan/passes/:passId/notes',
  'POST /api/v1/scan/passes/:passId/photo',
  'POST /api/v1/scan/help',
  'PUT /api/v1/scan/push',
  'POST /api/v1/scan/help/:id/cancel',
  'POST /api/v1/scan/help/:id/claim',
  'POST /api/v1/scan/help/:id/notes',
  'POST /api/v1/scan/help/:id/release',
  'POST /api/v1/scan/help/:id/resolve',
  'POST /api/v1/scan/approvals/override',
  'POST /api/v1/scan/approvals/override/:id',
  'GET /api/v1/scan/approvals/receipts',
  'POST /api/v1/scan/approvals/:id/not-me',
  'POST /api/v1/scan/pair/preview',
  'POST /api/v1/scan/practice/progress',
  'POST /api/v1/scan/resolve',
  'POST /api/v1/scan/roll-call',
  'POST /api/v1/scan/roll-call/:id/end',
  'POST /api/v1/scan/roll-call/:id/marks',
  'POST /api/v1/scan/scans/:scanId/undo',
  'POST /api/v1/scan/screen/act',
  'POST /api/v1/scan/screen/act/pin',
  'POST /api/v1/scan/screen/act/read',
  'POST /api/v1/scan/session/open-now',
  'POST /api/v1/scan/sign-out',
  'POST /api/v1/scan/staff',
  'POST /api/v1/scan/staff/badge',
  'POST /api/v1/scan/staff/badge/pin',
  'POST /api/v1/scan/staff/extend',
  'POST /api/v1/scan/staff/pin',
  'POST /api/v1/scan/staff/step-up',
  'POST /api/v1/scan/tag-jobs/:id/cancel',
  'POST /api/v1/scan/tag-jobs/:id/keyings',
  'POST /api/v1/scan/tag-jobs/:id/shown',
  'POST /api/v1/scan/tag-jobs/:id/tags',
  'POST /api/v1/scan/tag-enrollments/:id/complete',
  'POST /api/v1/scan/tag-enrollments/:id/decline',
  'POST /api/v1/scan/tags/bind',
  'POST /api/v1/scan/tags/bindings/:bindingId/undo',
  'POST /api/v1/scan/tags/inspect',
  'POST /api/v1/scan/tags/writes/:id/abort',
  'POST /api/v1/scan/tags/writes/:id/complete',
  'POST /api/v1/scan/unpair',
  'PUT /api/v1/scan/tag-devices/me',
  'PUT /api/v1/scan/draft',
  'POST /api/v1/scan/devices/:id/sign-out',
  'POST /api/v1/scan/devices/:id/pause',
  'POST /api/v1/scan/devices/:id/resume',
  'POST /api/v1/scan/tag-programs',
  'POST /api/v1/scan/tag-programs/:id/auth',
  'POST /api/v1/scan/tag-programs/:id/probe',
  'POST /api/v1/scan/tag-programs/:id/reauth',
  'POST /api/v1/scan/tag-programs/:id/result',
  'POST /api/v1/scan/tag-programs/:id/abort',
];

/** Guarded inside the handler or by a dispatching guard this test cannot see; migrate each to `auth`. */
const OWN_GUARD = [
  // A signed link: the signature is the credential (modules/org-lifecycle).
  'GET /api/v1/org-exports/:exportId/download',
  'GET /api/v1/identities',
  'GET /api/v1/orgs/invitations/accept',
  'POST /api/v1/orgs/invitations/accept',
  'POST /api/v1/orgs/invitations/preview',
];

const toRegex = (path: string) =>
  new RegExp(
    `^${path
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\/\*$/, '(?:/.*)?')
      .replace(/\*/g, '.*')
      .replace(/:[A-Za-z0-9_]+/g, '[^/]+')}/?$`,
  );

/** Each route (method and path) with the handlers that cover it: its own middleware, then anything mounted over its path. */
function coverage(
  routes: readonly RouterRoute[] = createApp({ stores: fakeAuth().stores }).routes,
): { key: string; route: RouterRoute; covering: RouterRoute[] }[] {
  const groups = new Map<string, number[]>();
  routes.forEach((r, i) => {
    if (r.method === 'ALL') return;
    const key = `${r.method} ${r.path}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  const found: { key: string; route: RouterRoute; covering: RouterRoute[] }[] = [];
  for (const [key, own] of groups) {
    const last = Math.max(...own);
    const route = routes[last];
    if (!route) continue;
    const sample = route.path.replace(/:[A-Za-z0-9_]+/g, 'x');
    const covering = routes.filter(
      (r, i) =>
        i < last &&
        (own.includes(i) ||
          ((r.method === 'ALL' || r.method === route.method) && toRegex(r.path).test(sample))),
    );
    found.push({ key, route, covering });
  }
  return found;
}

/** Routes (method and path) that no recognised guard covers and that are not declared public. */
function undecidedRoutes(routes?: readonly RouterRoute[]): string[] {
  return coverage(routes)
    .filter(
      ({ route, covering }) =>
        !(
          isPublicHandler(route.handler) ||
          covering.some((g) => isKnownGuard(g.handler) || enforcesKeyAccess(g.handler))
        ),
    )
    .map(({ key }) => key)
    .sort();
}

/** The sign-in level of every route a session guard covers; the strictest guard wins. */
function signInLevels(): Record<string, SignInLevel> {
  const levels: Record<string, SignInLevel> = {};
  for (const { key, covering } of coverage()) {
    const own = covering.map((g) => signInLevelOf(g.handler)).filter((l) => l !== undefined);
    if (own.length > 0)
      levels[key] = own.includes('strict') ? 'strict' : own.includes('idp') ? 'idp' : 'any';
  }
  return levels;
}

/** Routes an email-link session may call (holder features). Every other session route needs a strong sign-in. */
const HOLDER_ROUTES = [
  'GET /api/v1/me/profile', // Setup only until a personal OIDC sign-in.
  'GET /api/v1/me/data-requests',
  'GET /api/v1/me/data-requests/:id/export',
  'GET /api/v1/me/data-requests/orgs',
  'POST /api/v1/me/data-requests',
  'POST /api/v1/me/data-requests/:id/withdraw',
  'DELETE /api/v1/me/emails/:email',
  'DELETE /api/v1/me/passes/:id',
  'DELETE /api/v1/me/sessions/:id',
  'GET /api/v1/developer/access',
  'GET /api/v1/me/access',
  'GET /api/v1/me/approvals',
  'GET /api/v1/me/approvals/:id',
  'GET /api/v1/me/badges',
  'GET /api/v1/me/emails',
  'GET /api/v1/me/pass-removals/:id',
  'GET /api/v1/me/passes',
  'GET /api/v1/me/passes.pkpasses',
  'GET /api/v1/me/passes/:id',
  'GET /api/v1/me/passes/:id/barcode',
  'GET /api/v1/me/passes/:id/code',
  'GET /api/v1/me/sessions',
  'GET /api/v1/orgs/memberships/me',
  'GET /api/v1/scanner-apps',
  'POST /api/v1/me/approvals/:id/not-me',
  'POST /api/v1/me/badges/:staffId/not-me',
  'POST /api/v1/me/emails',
  'POST /api/v1/me/emails/:email/primary',
  'POST /api/v1/me/passes/:id/lost-phone',
  'POST /api/v1/me/passes/:id/lost-phone/confirmation',
  'POST /api/v1/me/passes/:id/refresh',
  'POST /api/v1/me/passes/:id/resend',
  'POST /api/v1/me/sessions/revoke-all',
  'POST /api/v1/me/tags/:id/lost',
  'PUT /api/v1/me/badges/:staffId/pin',
];

/**
 * Scope routes (`signIn: 'any'`) that also take a key: a session without console access reaches them as
 * own-only, so every handler here must show it only what that person started (`isOwnOnly`).
 */
const OWN_ONLY_ROUTES = ['GET /api/v1/operations', 'GET /api/v1/operations/:id'];
const SIGN_IN_ANY = [...HOLDER_ROUTES, ...OWN_ONLY_ROUTES].sort();

it("has a decision for every route, and only today's undecided ones are listed", () => {
  const listed = new Set([...PUBLIC, ...SCANNER, ...OWN_GUARD]);
  const found = new Set(undecidedRoutes());
  // Names the routes: give each new one `auth` (or `public: true`), or list it above; delete a stale line.
  expect({
    undecided: [...found].filter((route) => !listed.has(route)),
    declaredSinceListed: [...listed].filter((route) => !found.has(route)),
  }).toEqual({ undecided: [], declaredSinceListed: [] });
});

it('leaves no /api/v1 route open except the API document and "who am I"', () => {
  const open = PUBLIC.filter((route) => route.includes(' /api/v1/')).sort();
  expect(open).toEqual(['GET /api/v1/docs', 'GET /api/v1/openapi.json', 'GET /api/v1/session']);
});

it('names a scanner route that only a document-only key declaration covers', () => {
  const noop: MiddlewareHandler = (_c, next) => next();
  const app = new Hono();
  app.use('/api/v1/scan/resolve', declareKeyAccess(noop, { read: [], documentOnly: true }));
  app.post('/api/v1/scan/resolve', (c) => c.text('x'));
  app.post('/api/v1/scan/whatever', (c) => c.text('x'));
  expect(undecidedRoutes(app.routes)).toEqual([
    'POST /api/v1/scan/resolve',
    'POST /api/v1/scan/whatever',
  ]);
});

it('counts a guard that enforces key access as a decision', () => {
  const noop: MiddlewareHandler = (_c, next) => next();
  const app = new Hono();
  app.use('/api/v1/x', declareKeyAccess(noop, { read: ['passes:read'] }));
  app.get('/api/v1/x', (c) => c.text('x'));
  expect(undecidedRoutes(app.routes)).toEqual([]);
});

it('lets an email-link session reach only the holder routes, and deny every other session route by default', () => {
  const levels = signInLevels();
  expect(
    Object.entries(levels)
      .filter(([, level]) => level === 'any')
      .map(([key]) => key)
      .sort(),
  ).toEqual(SIGN_IN_ANY);
  // The console is on that list's complement; sandboxes, Try it, org close and accepting an invitation take no grace.
  for (const route of ['GET /api/v1/orgs', 'GET /api/v1/api-keys'])
    expect(levels[route], route).toBe('idp');
  for (const route of [
    'POST /api/v1/developer/sandbox',
    'DELETE /api/v1/developer/sandbox',
    'POST /api/v1/developer/sandbox/close',
    'POST /api/v1/developer/sandbox/recreate',
    'POST /api/v1/developer/try-token',
    'DELETE /api/v1/developer/try-token',
    'POST /api/v1/orgs/:orgId/close',
  ])
    expect(levels[route], route).toBe('strict');
});

/**
 * How each route a `platform` declaration covers treats a key (`key`, `key.unless` or none), and the scope it names.
 * A route under two platform guards is labelled by the most restrictive (person, then conditional, then key).
 */
function platformKeyRoutes(): {
  modes: Record<'key' | 'conditional' | 'person', string[]>;
  scopes: Set<string>;
} {
  const modes: Record<'key' | 'conditional' | 'person', string[]> = {
    key: [],
    conditional: [],
    person: [],
  };
  const scopes = new Set<string>();
  for (const { key, covering } of coverage()) {
    const decls = covering.map((g) => platformKeyOf(g.handler)).filter((d) => d !== undefined);
    const mode = (['person', 'conditional', 'key'] as const).find((m) =>
      decls.some((d) => d.mode === m),
    );
    if (!mode) continue;
    modes[mode].push(key);
    if (mode !== 'person') for (const d of decls) if (d.mode !== 'person') scopes.add(d.scope);
  }
  for (const list of Object.values(modes)) list.sort();
  return { modes, scopes };
}

/**
 * Every `platform` route has a written decision about keys: here it takes a Platform key, takes one unless the
 * request needs a person (`key: { unless }`), or is person-only (403 PERSON_REQUIRED). The lists are exact, so a new
 * `platform` route fails until it is put on one. No router-level `requireAdmin` guards a platform route any more: a
 * route that needs one writes `auth: { platform, key? }` and is listed here.
 */
const PLATFORM_KEY_ROUTES: string[] = [
  'DELETE /api/v1/identities/:id/push-key',
  'DELETE /api/v1/platform/idp/groups/:key',
  'DELETE /api/v1/users/:id/sessions/:sessionId',
  'GET /api/v1/audit/platform',
  'GET /api/v1/audit/platform/export',
  'GET /api/v1/identities/:id',
  'GET /api/v1/metrics/platform/developer',
  'GET /api/v1/metrics/platform/overview',
  'GET /api/v1/orgs',
  'GET /api/v1/orgs/:id',
  'GET /api/v1/platform/access-requests',
  'GET /api/v1/platform/access-requests/:id',
  'GET /api/v1/platform/apple-calls',
  'GET /api/v1/platform/apple/identities',
  'GET /api/v1/platform/apple/identity-moves',
  'GET /api/v1/platform/apple/identity-moves/preview',
  'GET /api/v1/platform/billing/linkage',
  'GET /api/v1/platform/billing/quotes',
  'GET /api/v1/platform/billing/quotes/:id',
  'GET /api/v1/platform/billing/statements',
  'GET /api/v1/platform/billing/statements/:sid',
  'GET /api/v1/platform/catalog/versions',
  'GET /api/v1/platform/catalog/versions/:id',
  'GET /api/v1/platform/catalog/versions/:id/diff',
  'GET /api/v1/platform/catalog/versions/:id/publish-status',
  'GET /api/v1/platform/closed-orgs',
  'GET /api/v1/platform/entitlement-presets',
  'GET /api/v1/platform/idp',
  'GET /api/v1/platform/idp/calls',
  'GET /api/v1/platform/idp/drift',
  'GET /api/v1/platform/idp/groups',
  'GET /api/v1/platform/idp/groups/:key/claims',
  'GET /api/v1/platform/idp/groups/:key/members',
  'GET /api/v1/platform/idp/groups/:key/rules',
  'GET /api/v1/platform/idp/groups/platform_admin/members',
  'GET /api/v1/platform/idp/setup',
  'GET /api/v1/platform/invitations',
  'GET /api/v1/platform/orgs/:id/billing/credits',
  'GET /api/v1/platform/orgs/:id/billing/overlay',
  'GET /api/v1/platform/orgs/:id/entitlements',
  'GET /api/v1/platform/orgs/:id/plan',
  'GET /api/v1/platform/orgs/:id/usage',
  'GET /api/v1/platform/orgs/:id/usage/daily',
  'GET /api/v1/platform/orgs/:orgId/retention/holds',
  'GET /api/v1/platform/orgs/:orgId/retention/receipts',
  'GET /api/v1/platform/orgs/:orgId/retention/receipts/:receiptId/download',
  'GET /api/v1/platform/retention/receipts',
  'GET /api/v1/platform/retention/receipts/:receiptId/download',
  'GET /api/v1/platform/settings',
  'GET /api/v1/platform/wallet-credentials',
  'GET /api/v1/platform/wallet-credentials/:id/checks/:checkId',
  'GET /api/v1/platform/wallet-credentials/migrate',
  'GET /api/v1/platform/wallet-enrolments',
  'GET /api/v1/platform/wallet-release',
  'GET /api/v1/status',
  'GET /api/v1/status/incidents',
  'GET /api/v1/status/incidents/:id',
  'GET /api/v1/status/workflows',
  'GET /api/v1/users',
  'GET /api/v1/users/:id',
  'GET /api/v1/users/:id/access',
  'GET /api/v1/users/:id/claims',
  'GET /api/v1/users/:id/passes',
  'PATCH /api/v1/platform/billing/quotes/:id',
  'PATCH /api/v1/platform/catalog/versions/:id',
  'PATCH /api/v1/platform/idp/groups/:key',
  'PATCH /api/v1/platform/idp/groups/:key/claims',
  'PATCH /api/v1/status/incidents/:id',
  'PATCH /api/v1/status/incidents/:id/updates/:updateId',
  'PATCH /api/v1/users/:id',
  'PATCH /api/v1/users/:id/claims',
  'POST /api/v1/identities',
  'POST /api/v1/identities/:id/apns-check',
  'POST /api/v1/identities/:id/rotate',
  'POST /api/v1/orgs',
  'POST /api/v1/platform/billing/linkage/:id/combine',
  'POST /api/v1/platform/billing/linkage/:id/dismiss',
  'POST /api/v1/platform/billing/quotes',
  'POST /api/v1/platform/billing/quotes/:id/accept',
  'POST /api/v1/platform/billing/quotes/:id/expire',
  'POST /api/v1/platform/billing/quotes/:id/send',
  'POST /api/v1/platform/billing/quotes/estimate',
  'POST /api/v1/platform/billing/statements/:sid/approve',
  'POST /api/v1/platform/billing/statements/:sid/issue',
  'POST /api/v1/platform/billing/statements/:sid/mark-failed',
  'POST /api/v1/platform/billing/statements/:sid/mark-invoiced',
  'POST /api/v1/platform/billing/statements/:sid/mark-paid',
  'POST /api/v1/platform/billing/statements/:sid/refund',
  'POST /api/v1/platform/billing/statements/:sid/reissue',
  'POST /api/v1/platform/billing/statements/:sid/rerate',
  'POST /api/v1/platform/billing/statements/:sid/void',
  'POST /api/v1/platform/billing/statements/:sid/write-off',
  'POST /api/v1/platform/catalog/versions',
  'POST /api/v1/platform/catalog/versions/:id/validate',
  'POST /api/v1/platform/idp/groups',
  'POST /api/v1/platform/idp/groups/ensure',
  'POST /api/v1/platform/idp/reconcile',
  // AS-4: setup only tightens PassBook's own app and connection; the freeze still stops it.
  'POST /api/v1/platform/idp/scim-token/rotate',
  'POST /api/v1/platform/orgs/:id/billing/credits',
  'POST /api/v1/platform/orgs/:id/billing/credits/:creditId/revoke',
  'POST /api/v1/platform/orgs/:id/billing/event-passes/:pid/start',
  'POST /api/v1/platform/orgs/:id/billing/overlay',
  'POST /api/v1/platform/orgs/:id/billing/plan',
  'POST /api/v1/platform/orgs/:orgId/retention/holds',
  'POST /api/v1/platform/orgs/:orgId/wallet-accounts/google/managed',
  'POST /api/v1/platform/orgs/:orgId/wallet-accounts/google/managed/complete',
  'POST /api/v1/platform/wallet-credentials/:id/check',
  'POST /api/v1/platform/wallet-credentials/:id/rotate-key',
  'POST /api/v1/platform/wallet-credentials/migrate',
  'POST /api/v1/status/incidents',
  'POST /api/v1/status/incidents/:id/resolve',
  'POST /api/v1/status/incidents/:id/updates',
  'POST /api/v1/status/incidents/:id/withdraw',
  'POST /api/v1/users/:id/sessions/revoke',
  'PUT /api/v1/identities/:id/push-key',
  'PUT /api/v1/platform/orgs/:id/entitlements',
  'PUT /api/v1/platform/wallet-credentials',
  'PUT /api/v1/platform/wallet-credentials/:id/cards',
];
const PLATFORM_KEY_CONDITIONAL: string[] = [
  // Refused to a key when it names isDefault (P3: choosing the default identity decides who signs passes).
  'PATCH /api/v1/identities/:id',
  // Refused to a key on a personal org (P3: the platform's break-glass over a person's own org).
  'POST /api/v1/orgs/:id/status',
  // Refused to a key unless it is a preview or names items without signup_settings (P4: the sign-up policy decides who gets in).
  'POST /api/v1/platform/idp/setup',
  // Refused to a key unless it is a dry run (P3: the apply is the owner's go/no-go).
  'POST /api/v1/platform/wallet-release/:provider/:mode/enable-ready',
  // Refused to a key unless it is a dry run (P3: ends memberships, sponsorships, keys and sessions; a loop is a mass lockout).
  'POST /api/v1/users/:id/offboard',
  // Refused to a key unless it grants developer or support (the personal role entitles a non-admin to an org; a person grants it).
  'POST /api/v1/users/:id/roles',
  // Refused to a key when it names the personal preset (every personal org is on it; a person changes it).
  'PUT /api/v1/platform/entitlement-presets',
  // Refused to a key when it names an auth.* or oidc.* setting (P4: it decides who gets in).
  'PUT /api/v1/platform/settings',
];
/**
 * Person-only by design (§2.3): no `key`, each with its criterion. A follow-up that adds keys never touches this list.
 */
const PERSON_ONLY_PLATFORM_ROUTES: string[] = [
  // Names of personal organizations, which a key may not see.
  'GET /api/v1/platform/personal-org-labels',
  // Independent, named reviewers for a correction of a protected identity attribute.
  'GET /api/v1/users/profile-corrections/subject/:userId',
  'POST /api/v1/users/profile-corrections/:id/review',
  'POST /api/v1/users/profile-corrections/reviewers',
  // Step-up parity: group membership and invitations decide who gets access; a key may not make them.
  'DELETE /api/v1/platform/idp/groups/:key/members/:id',
  'DELETE /api/v1/platform/idp/groups/:key/rules/:id',
  'DELETE /api/v1/platform/idp/groups/platform_admin/members/:id',
  'DELETE /api/v1/users/:id/platform-admin',
  'DELETE /api/v1/platform/invitations/:id',
  'POST /api/v1/platform/idp/groups/:key/rules',
  'POST /api/v1/platform/idp/groups/:key/members',
  'POST /api/v1/platform/idp/groups/platform_admin/members',
  'POST /api/v1/users/:id/platform-admin',
  'POST /api/v1/platform/invitations',
  'POST /api/v1/platform/invitations/:id/resend',
  // Deciding who may join PassBook: a person's call with a fresh sign-in.
  'DELETE /api/v1/platform/access-requests/:id',
  'POST /api/v1/platform/access-requests/:id/decline',
  'POST /api/v1/platform/access-requests/:id/reopen',
  // S6: the CLI kill switch ends other people's CLI tokens: a platform admin with a recent Polaris ID sign-in.
  'POST /api/v1/platform/cli-tokens/revoke',
  // Sends a test alert out; needs a signed-in platform admin with step-up.
  'POST /api/v1/platform/alerts/test',
  // P3: PassBook's own Apple signing identities: adding one or choosing the default decides who signs passes.
  'POST /api/v1/platform/apple/identities',
  'POST /api/v1/platform/apple/identities/:id/default',
  // P3: moving orgs between signing identities re-signs their passes; the arm step is the go/no-go.
  'POST /api/v1/platform/apple/identity-moves',
  'POST /api/v1/platform/apple/identity-moves/:moveId/arm',
  // S4: a developer's device passes sign with PassBook's device-test identity; voiding or unblocking one is a person's call.
  'POST /api/v1/platform/device-passes/unblock',
  'POST /api/v1/platform/device-passes/void',
  // P3: hard-deletes the identity, its credential and the team's last push key.
  'DELETE /api/v1/identities/:id',
  // P3: closes the org with platform authority, the act §2.3 lists as person-only.
  'DELETE /api/v1/orgs/:id',
  // P4: moves a person's sign-in identity.
  'DELETE /api/v1/users/:id/emails/:email',
  // P2: restores a role the Polaris ID owner paused.
  'DELETE /api/v1/users/:id/holds/:role',
  // E6-04: a new certificate is a signing decision; a person with a recent sign-in asks for it.
  'POST /api/v1/identities/:id/renew',
  // P3: irreversible, every pass the certificate signed stops updating.
  'POST /api/v1/identities/:id/revoke-certificate',
  // AI: the budget view names the monthly spend and the kill switch; Platform keys are refused (budget.test.ts).
  'GET /api/v1/platform/assistant/budget',
  // D17-10: a publish that raises a gate waits 24 h; publish, retire, cancel and the hold views are a person's.
  'GET /api/v1/platform/catalog/versions/:id/impact',
  'GET /api/v1/platform/catalog/versions/:id/publish-hold',
  'POST /api/v1/platform/catalog/versions/:id/publish',
  'POST /api/v1/platform/catalog/versions/:id/publish/cancel',
  'POST /api/v1/platform/catalog/versions/:id/retire',
  // P1: the emergency stop, lifted only in Polaris ID.
  'POST /api/v1/platform/idp/freeze',
  // P1: clearing the breaker is a decision about what tripped it.
  'POST /api/v1/platform/idp/scim-breaker/clear',
  // P1: emergency revoke of the SCIM token; rotating gives Polaris ID the next one.
  'POST /api/v1/platform/idp/scim-token/revoke',
  // A notice to a tenant's admins goes out in PassBook's name.
  'POST /api/v1/platform/orgs/:id/security-notice',
  // P3: releasing a legal hold lets a purge run.
  'POST /api/v1/platform/orgs/:orgId/retention/holds/:holdId/release',
  // P2/P3: PLATFORM_ADMIN_PURPOSES, SQL-fenced to a platform session.
  'POST /api/v1/platform/orgs/:orgId/wallet-enrolments/:mode/:provider/hold',
  // P2/P3: PLATFORM_ADMIN_PURPOSES, SQL-fenced to a platform session.
  'POST /api/v1/platform/orgs/:orgId/wallet-enrolments/:mode/:provider/release',
  // P3: irreversible, a revoked credential stops issuing.
  'POST /api/v1/platform/wallet-credentials/:id/revoke',
  // P2/P3: PLATFORM_ADMIN_PURPOSES (migration resolve).
  'POST /api/v1/platform/wallet-credentials/migrate/resolve',
  // D19b-10: revokes a suspended org's credentials; a key may not clean up after a key.
  'POST /api/v1/orgs/:id/credentials/revoke',
  // P4: moves a person's sign-in identity.
  'POST /api/v1/users/:id/emails',
  // P4: moves a person's sign-in identity.
  'POST /api/v1/users/:id/emails/:email/primary',
  // P2: removes a role the Polaris ID owner added in Polaris ID.
  'POST /api/v1/users/:id/roles/:role/remove-external',
];

it('pins which platform routes take a key and which are person-only', () => {
  const { modes } = platformKeyRoutes();
  expect(modes.key).toEqual(PLATFORM_KEY_ROUTES);
  expect(modes.conditional).toEqual(PLATFORM_KEY_CONDITIONAL);
  expect(modes.person).toEqual([...PERSON_ONLY_PLATFORM_ROUTES].sort());
});

it('makes a platform scope mintable exactly when a route accepts it by key', () => {
  const { scopes } = platformKeyRoutes();
  if (scopes.size > 0) scopes.add('platform:read');
  // Money routes take it as a second gate, not as the route's own scope.
  scopes.add(MONEY_PLATFORM_SCOPE);
  expect([...MINTABLE_PLATFORM_SCOPES].sort()).toEqual([...scopes].sort());
});

/** The scope routes a Platform key may read (`platformKeys: 'own'`): only what that key started. Nothing else takes it. */
it('lets a Platform key into the operations reads and no other scope route', () => {
  const own = coverage()
    .filter(({ covering }) => covering.some((g) => isPlatformKeysOwn(g.handler)))
    .map(({ key }) => key)
    .sort();
  expect(own).toEqual(['GET /api/v1/operations', 'GET /api/v1/operations/:id']);
});
