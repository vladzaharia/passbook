import { expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/fake-auth.ts';
import {
  APP_ALLOWED_ROUTES,
  APP_DENIED_GROUPS,
  APP_DENIED_ROUTES,
  APP_NEVER_GROUPS,
  APP_READ_ONLY_GROUPS,
  APP_STEP_UP_ROUTES,
  appSessionAllows,
  appSessionVerdict,
  inGroup,
  isReadOnlyViolation,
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
      appSessionVerdict([route]) === 'deny' &&
      !APP_DENIED_ROUTES.includes(route) &&
      !APP_DENIED_GROUPS.some((group) => inGroup(route, group)),
  );
  // Name each: add it to APP_ALLOWED_ROUTES, or put its group in APP_DENIED_GROUPS.
  expect(unclassified).toEqual([]);
});

it('names each exact denied route, and it exists', () => {
  expect(APP_DENIED_ROUTES.filter((route) => !registered.includes(route))).toEqual([]);
});

it('lists only routes that exist, each in one class', () => {
  const listed = [...APP_ALLOWED_ROUTES, ...APP_STEP_UP_ROUTES];
  expect(listed.filter((route) => !registered.includes(route))).toEqual([]);
  expect(new Set(listed).size).toBe(listed.length);
});

it('puts no route in both the allowed and the step-up list', () => {
  const both = APP_ALLOWED_ROUTES.filter((route) => APP_STEP_UP_ROUTES.includes(route));
  expect(both).toEqual([]);
});

it('lists no write in a read-only group as allowed or step-up', () => {
  const writes = [...APP_ALLOWED_ROUTES, ...APP_STEP_UP_ROUTES].filter(isReadOnlyViolation);
  expect(writes).toEqual([]);
  // The verdict agrees: a registered write there is denied, whatever the lists say.
  const inReadOnly = registered.filter((route) =>
    APP_READ_ONLY_GROUPS.some((group) => inGroup(route, group)),
  );
  expect(inReadOnly.length).toBeGreaterThan(0);
  for (const route of inReadOnly.filter(isReadOnlyViolation)) {
    expect(appSessionVerdict([route])).toBe('deny');
  }
});

it('gives every registered route exactly one verdict: allow, step-up or deny', () => {
  const counts = { allow: 0, 'step-up': 0, deny: 0 };
  for (const route of registered) {
    const verdict = appSessionVerdict([route]);
    counts[verdict] += 1;
    expect(['allow', 'step-up', 'deny']).toContain(verdict);
    expect(APP_ALLOWED_ROUTES.includes(route)).toBe(verdict === 'allow');
    expect(APP_STEP_UP_ROUTES.includes(route)).toBe(verdict === 'step-up');
  }
  expect(counts.allow).toBe(APP_ALLOWED_ROUTES.length);
  expect(counts['step-up']).toBe(APP_STEP_UP_ROUTES.length);
  expect(counts.allow + counts['step-up'] + counts.deny).toBe(registered.length);
});

it('never puts a step-up route in a never-reachable group', () => {
  const reached = APP_STEP_UP_ROUTES.filter((route) =>
    APP_NEVER_GROUPS.some((group) => inGroup(route, group)),
  );
  expect(reached).toEqual([]);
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
