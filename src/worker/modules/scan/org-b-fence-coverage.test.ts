import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { orgSsoStatusOfHandler } from '../../platform/openapi.ts';
import { nfcRows } from '../nfc/org-b-fence-nfc-rows-test-fixtures.ts';
import { consoleRows } from './org-b-fence-console-rows-test-fixtures.ts';
import { kioskRows } from './org-b-fence-kiosk-rows-test-fixtures.ts';
import { CLOSED, routeKey } from './org-b-fence-table-test-fixtures.ts';
import { tenantRows } from './org-b-fence-tenant-rows-test-fixtures.ts';
import { orgBFenceKit } from './org-b-fence-test-fixtures.ts';

// Every scoped route of the scan and NFC surface has an org B row and an org A twin in a table, so
// a route added without one fails here. An undecided route (no declaration) is refused to any org
// sign-on session; one that stops being refused must get a row.
const SURFACE = /^\/api\/v1\/(scan|nfc)/;
const tabled = new Set(
  [...consoleRows, ...tenantRows, ...kioskRows, ...nfcRows].map((r) => routeKey(r.method, r.path)),
);

/** Scoped routes with no org input to fence: none. Add one here with the reason, never a row-less route. */
const NO_ORG_INPUT = new Set<string>([]);

const app = createApp({ stores: fakeAuth().stores });
const surface = app.routes
  .filter((r) => SURFACE.test(r.path))
  .map((r) => ({
    key: routeKey(r.method, r.path),
    method: r.method,
    path: r.path,
    status: orgSsoStatusOfHandler(r.handler),
  }));
const appKeys = new Set(app.routes.map((r) => routeKey(r.method, r.path)));
const scoped = [...new Set(surface.filter((r) => r.status === 'scoped').map((r) => r.key))];
const undecided = surface.filter((r) => r.status === 'undecided' && !tabled.has(r.key));

describe('org B fence coverage', () => {
  it('finds the scoped routes', () => {
    expect(scoped.length).toBeGreaterThan(50);
  });

  it.each(scoped)('%s has a table row', (key) => {
    expect(tabled.has(key) || NO_ORG_INPUT.has(key), `no org B row for ${key}`).toBe(true);
  });

  it('every row names a route that exists', () => {
    expect([...tabled].filter((key) => !appKeys.has(key))).toEqual([]);
  });

  describe('undecided routes without a row', () => {
    const fence = orgBFenceKit();
    beforeAll(async () => {
      await fence.setup();
    }, 60_000);

    it.each(undecided.map((r) => [r.key, r] as const))(
      '%s is refused to an org sign-on session',
      async (_key, route) => {
        const id = crypto.randomUUID();
        const path = route.path.replace(/^\/api\/v1/, '').replace(/:\w+/g, id);
        const body = route.method === 'GET' ? undefined : {};
        const response = await fence.s.call(route.method, path, body, fence.st.headers);
        await expectProblem(response, CLOSED[0], CLOSED[1]);
      },
    );
  });
});
