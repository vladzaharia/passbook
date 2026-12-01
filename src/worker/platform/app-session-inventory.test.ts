import { expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/fake-auth.ts';
import {
  APP_ALLOWED_ROUTES,
  APP_DENIED_GROUPS,
  APP_NEVER_GROUPS,
  appSessionAllows,
  inGroup,
} from '../../shared/contracts/app-session-scope.ts';
import { createApp } from '../app.ts';

// An app session is deny-by-default (`app-session-scope.ts`). Every registered route is either allowed
// by name or sits in a denied group; a new route is neither until someone decides. The lists may only
// shrink where a route is removed, and an allowed route never sits in a never-reachable group.

const registered = [
  ...new Set(
    createApp({ stores: fakeAuth().stores })
      .routes.filter((r) => r.method !== 'ALL')
      .map((r) => `${r.method} ${r.path}`),
  ),
].sort();

it('classifies every registered route as app-allowed or app-denied', () => {
  const unclassified = registered.filter(
    (route) =>
      !appSessionAllows([route]) && !APP_DENIED_GROUPS.some((group) => inGroup(route, group)),
  );
  // Name each: add it to APP_ALLOWED_ROUTES, or put its group in APP_DENIED_GROUPS.
  expect(unclassified).toEqual([]);
});

it('allows only routes that exist', () => {
  expect(APP_ALLOWED_ROUTES.filter((route) => !registered.includes(route))).toEqual([]);
  expect(new Set(APP_ALLOWED_ROUTES).size).toBe(APP_ALLOWED_ROUTES.length);
});

it('never allows platform admin, billing, API keys, SSO, identities, users or audit', () => {
  const reached = APP_ALLOWED_ROUTES.filter((route) =>
    APP_NEVER_GROUPS.some((group) => inGroup(route, group)),
  );
  expect(reached).toEqual([]);
  for (const route of [
    'GET /api/v1/platform/orgs',
    'GET /api/v1/api-keys',
    'POST /api/v1/api-keys',
    'GET /api/v1/users',
    'GET /api/v1/audit',
    'GET /api/v1/identities',
    'GET /api/v1/orgs/:id/billing',
    'GET /api/v1/orgs/:id/plan',
    'GET /api/v1/scans/export',
    'POST /api/v1/scanners/:id/token',
    'POST /api/v1/nfc/keysets/:id/rotate',
    'POST /api/v1/me/emails',
  ])
    expect(appSessionAllows([route]), route).toBe(false);
});

it('allows a request only when every matched route is allowed, and none matched is a refusal', () => {
  expect(appSessionAllows(['GET /api/v1/scan/session'])).toBe(true);
  expect(appSessionAllows(['GET /api/v1/scan/session', 'GET /api/v1/users'])).toBe(false);
  expect(appSessionAllows([])).toBe(false);
});
