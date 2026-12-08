import type { RouterRoute } from 'hono/types';
import { expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/fake-auth.ts';
import { makeEnv } from '../../../test/helpers/index.ts';
import { createApp } from '../app.ts';
import { ManualClock } from './clock.ts';
import { orgSsoStatusOfHandler } from './openapi.ts';
import { ORG_SSO_UNDECIDED } from './org-sso-undecided.ts';
import { scopedOwns } from './router-scope.ts';
import { signInLevelOf } from './sign-in-guard.ts';

const routes = createApp({ stores: fakeAuth().stores }).routes;

const toRegex = (path: string) =>
  new RegExp(
    `^${path
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\/\*$/, '(?:/.*)?')
      .replace(/\*/g, '.*')
      .replace(/:[A-Za-z0-9_]+/g, '[^/]+')}/?$`,
  );

const own = (route: RouterRoute) =>
  routes.filter((r) => r.method === route.method && r.path === route.path);

/** Session guards mounted over a route's path (`router.use`), not its own `register` chain. */
function routerGuards(route: RouterRoute): RouterRoute[] {
  const last = Math.max(...own(route).map((r) => routes.indexOf(r)));
  const sample = route.path.replace(/:[A-Za-z0-9_]+/g, 'x');
  return routes.filter(
    (r, i) =>
      i < last &&
      !(r.method === route.method && r.path === route.path) &&
      (r.method === 'ALL' || r.method === route.method) &&
      toRegex(r.path).test(sample) &&
      signInLevelOf(r.handler) !== undefined &&
      // A `guard()` reaches only its own router's routes, not others mounted on the same prefix.
      scopedOwns(r.handler, r.path.replace(/\/\*$/, ''), route.method, sample) !== false,
  );
}

const statuses = routes
  .filter((r) => r.method !== 'ALL')
  .map((route) => ({
    key: `${route.method} ${route.path}`,
    route,
    status: orgSsoStatusOfHandler(route.handler),
  }));

it('declares a route that an org sign-on session may reach', () => {
  const declared = statuses.filter((s) => s.status === 'scoped' || s.status === 'open');
  // `open` is an org-less route that shows scopeOrg only; each one is named here.
  expect(
    declared
      .filter((s) => s.status === 'open')
      .map((s) => s.key)
      .sort(),
  ).toEqual(['GET /api/v1/orgs/memberships/me', 'GET /api/v1/screen-presets']);
  expect(declared.length).toBeGreaterThan(100);
});

it('lists every session route that declares nothing, and only those', () => {
  const found = [
    ...new Set(statuses.filter((s) => s.status === 'undecided').map((s) => s.key)),
  ].sort();
  expect(found).toEqual([...ORG_SSO_UNDECIDED].sort());
});

it('puts no scoped or open route behind a router-level session guard', () => {
  // A guard mounted with `router.use` runs before `register` states the declaration and so refuses an org sign-on
  // session: such a route must move its guard into `spec.auth` before it declares anything.
  const behind = statuses
    .filter((s) => s.status === 'scoped' || s.status === 'open')
    .filter((s) => routerGuards(s.route).length > 0)
    .map((s) => s.key)
    .sort();
  expect(behind).toEqual([]);
});

it('refuses an org sign-on session on every GET behind a session guard that declares nothing', async () => {
  // Routes with no `spec.auth` are invisible to the statuses above; the session store refuses them all the same.
  const env = await makeEnv();
  const fake = fakeAuth();
  fake.bindSessions(env.DB, new ManualClock());
  const app = createApp({ stores: fake.stores });
  const headers = fake.orgSso({ scopeOrg: 'org-a' });
  const bare = routes
    .filter((r) => r.method === 'GET' && !r.path.includes(':') && !r.path.includes('*'))
    .filter((r) => orgSsoStatusOfHandler(r.handler) === undefined && routerGuards(r).length > 0);
  expect(bare.length).toBeGreaterThan(0);
  for (const route of new Set(bare.map((r) => r.path))) {
    const res = await app.request(route, { headers }, env);
    expect(res.status, route).not.toBe(200);
  }
}, 60_000);
