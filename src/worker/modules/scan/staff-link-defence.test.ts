import { describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { setupStaffLinkKit } from './staff-link-test-fixtures.ts';
import { grantScanMembership } from './test-kit.ts';

describe.each(['false', 'true'])(
  'a staff-only person, OIDC_CONSOLE_GROUP_REQUIRED=%s',
  (required) => {
    const setup = () => setupStaffLinkKit({ OIDC_CONSOLE_GROUP_REQUIRED: required });

    it('reaches the access list and nothing else', async () => {
      const k = await setup();
      const h = k.login.headers;
      const orgId = k.kit.org.id;
      expect((await k.call('GET', '/scan/me/access', h)).status).toBe(200);
      const denied: [string, string, unknown?][] = [
        ['GET', `/orgs/${orgId}`],
        ['GET', `/passes?orgId=${orgId}`],
        ['GET', `/api-keys?orgId=${orgId}`],
        ['POST', '/api-keys', { orgId, name: 'k', scopes: [] }],
        ['GET', '/platform/settings'],
        [
          'POST',
          '/scanning-sessions/join',
          { sessionId: k.sessionId, deviceKey: crypto.randomUUID() },
        ],
      ];
      for (const [method, path, body] of denied) {
        const res = await k.call(method, path, h, body);
        expect([method, path, res.status]).toEqual([
          method,
          path,
          expect.toBeOneOf([401, 403, 404]),
        ]);
      }
      const bench = await k.call('GET', '/workbench/contexts', h);
      expect(await bench.text()).not.toContain(orgId);
      const list = await k.call('GET', '/scanning-sessions', h);
      if (required === 'true') expect(list.status).toBe(403);
      else {
        expect(list.status).toBe(200);
        expect(await list.json()).toMatchObject({ items: [] });
      }
    });
  },
);

describe('a member of another org who is staff in this one', () => {
  it('keeps console access to their own org with the group off, and none to this one', async () => {
    const k = await setupStaffLinkKit({ OIDC_CONSOLE_GROUP_REQUIRED: 'false' });
    const orgB = await makeOrg(k.kit.fx);
    await grantScanMembership(k.kit.fx, orgB.id, k.user.id);
    const h = k.login.headers;
    expect((await k.call('GET', `/passes?orgId=${orgB.id}`, h)).status).toBe(200);
    expect((await k.call('GET', `/passes?orgId=${k.kit.org.id}`, h)).status).toBeOneOf([
      401, 403, 404,
    ]);
    expect((await k.call('GET', '/scan/me/access', h)).status).toBe(200);
  });
});
