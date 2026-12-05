import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg, makePass, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { grantKitMembership } from './apple-release-test-fixtures.ts';
import { type Kit, setupKit } from './pass-test-fixtures.ts';
import { getPass } from './repo-read-pass.ts';
import { setupTenantTestAuth, type TenantTestAuth } from './tenant-test-fixtures.ts';

const ORIGIN = 'https://wallet.test';
let kit: Kit;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;
let personalId: string;
let personalPassId: string;
let ordinaryPassId: string;
let ownerHeaders: Record<string, string>;
let platformKey: Record<string, string>;

type Page = { items: { id: string; orgId: string }[]; count?: number };
const get = (path: string, headers: Record<string, string>) =>
  app.request(`${ORIGIN}/api/v1${path}`, { headers }, kit.env);

beforeAll(async () => {
  kit = await setupKit();
  const owner = await makeUser(kit.fx);
  personalId = (await makeOrg(kit.fx, { personalUserId: owner.id })).id;
  auth = await setupTenantTestAuth(kit, [kit.org.id]);
  await grantKitMembership(kit, personalId, owner.id, ['org_admin']);
  ownerHeaders = {
    ...(await makeSession(kit.fx, { userId: owner.id, roles: ['user'] })).headers,
    origin: ORIGIN,
  };
  app = createApp({ stores: auth.stores, clock: kit.clock });
  platformKey = await auth.apiKey({ orgId: null, scopes: ['passes:read'] });
  personalPassId = (
    await makePass(kit.fx, { orgId: personalId, template: kit.template, persist: false })
  ).id;
  ordinaryPassId = (await kit.pass({ holderEmail: 'a@example.com' })).id;
});

const BY_ID = [
  '',
  '/versions/1',
  '/diff?from=1&to=1',
  '/check-in',
  '/member-photo',
  '/member-photo/image',
  '/assets',
  '/prints',
  '/channels',
];

describe('a platform key and a personal organization', () => {
  it.each(BY_ID)('answers GET /passes/{id}%s as for an unknown pass', async (suffix) => {
    const personal = await get(`/passes/${personalPassId}${suffix}`, platformKey);
    const unknown = await get(`/passes/no-such-pass${suffix}`, platformKey);
    await expectProblem(personal, 404, 'PASS_NOT_FOUND');
    expect(personal.status).toBe(unknown.status);
    const strip = ({ instance: _i, requestId: _r, ...rest }: Record<string, unknown>) => rest;
    expect(strip((await personal.json()) as Record<string, unknown>)).toEqual(
      strip((await unknown.json()) as Record<string, unknown>),
    );
  });

  it.each(['/passes?orgId=', '/passes/views?orgId=', '/passes/bulk-runs/current?orgId='])(
    'answers %s<personal> 403 ORG_FORBIDDEN, like an unknown organization',
    async (path) => {
      const personal = await get(`${path}${personalId}`, platformKey);
      const unknown = await get(`${path}no-such-org`, platformKey);
      await expectProblem(personal, 403, 'ORG_FORBIDDEN');
      await expectProblem(unknown, 403, 'ORG_FORBIDDEN');
    },
  );

  it('omits personal organizations from a cross-org list and its count', async () => {
    const all = (await (
      await get('/passes?orgId=all&count=true&limit=200', platformKey)
    ).json()) as Page;
    expect(all.items.some((p) => p.orgId === personalId)).toBe(false);
    expect(all.items.some((p) => p.id === ordinaryPassId)).toBe(true);
    const named = (await (
      await get(`/passes?orgId=all&orgIds=${personalId},${kit.org.id}&count=true`, platformKey)
    ).json()) as Page;
    expect(named.items.map((p) => p.id)).toEqual([ordinaryPassId]);
    expect(named.count).toBe(1);
  });

  it('leaves an ordinary organization to the platform key', async () => {
    const res = await get(`/passes/${ordinaryPassId}`, platformKey);
    expect(res.status).toBe(200);
    expect((await get(`/passes?orgId=${kit.org.id}`, platformKey)).status).toBe(200);
  });

  it("lets the owner's session read its personal organization", async () => {
    const admin = ownerHeaders;
    expect((await get(`/passes/${personalPassId}`, admin)).status).toBe(200);
    const list = (await (await get(`/passes?orgId=${personalId}`, admin)).json()) as Page;
    expect(list.items.map((p) => p.id)).toEqual([personalPassId]);
  });

  it('still reads personal passes from a cron or queue context', async () => {
    const ctx = createServiceContext(kit.env);
    const pass = await getPass(ctx.env.DB, personalPassId, null);
    expect(pass?.orgId).toBe(personalId);
  });
});
