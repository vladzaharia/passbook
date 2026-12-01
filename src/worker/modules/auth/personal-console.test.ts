import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { workbenchKit } from '../workbench/workbench-test-fixtures.ts';

let t: Awaited<ReturnType<typeof workbenchKit>>;
const env = () => t.kit.env as unknown as Record<string, string | undefined>;
beforeAll(async () => {
  t = await workbenchKit();
  env().OIDC_CONSOLE_GROUP_REQUIRED = 'true';
});
afterAll(() => {
  env().OIDC_CONSOLE_GROUP_REQUIRED = 'false';
});

/** A personal-group holder with their personal org (org admin) and no console group. */
async function holder(amr: 'oidc' | 'magic_link' = 'oidc') {
  const user = await makeUser(t.kit.f);
  const org = await makeOrg(t.kit.f, { personalUserId: user.id });
  await t.join(user.id, org.id, ['org_admin']);
  const session = await makeSession(t.kit.f, { userId: user.id, roles: ['user', 'personal'], amr });
  return { user, orgId: org.id, headers: session.headers };
}
const members = (orgId: string, headers: Record<string, string>) =>
  t.call('GET', `/orgs/${orgId}/memberships`, headers);

describe('personal holder console (OIDC_CONSOLE_GROUP_REQUIRED on)', () => {
  it('opens their own personal org without the console group', async () => {
    const h = await holder();
    const res = await members(h.orgId, h.headers);
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it("is refused on another user's personal org", async () => {
    const h = await holder();
    const other = await holder();
    await expectProblem(await members(other.orgId, h.headers), 403, 'CONSOLE_ACCESS_REQUIRED');
  });

  it('is refused on a standard org they belong to', async () => {
    const h = await holder();
    const standard = await makeOrg(t.kit.f);
    await t.join(h.user.id, standard.id, ['org_admin']);
    await expectProblem(await members(standard.id, h.headers), 403, 'CONSOLE_ACCESS_REQUIRED');
  });

  it('is refused on a standard org the body names while the query names their personal org', async () => {
    const h = await holder();
    const standard = await makeOrg(t.kit.f);
    await t.join(h.user.id, standard.id, ['org_admin']);
    const body = (orgId: string) => ({
      orgId,
      kind: 'message',
      target: { templateIds: [t.kit.f.ids.id()] },
      patch: { message: 'hi' },
    });
    const post = (orgId: string) =>
      t.call('POST', `/broadcasts?orgId=${h.orgId}`, h.headers, body(orgId));
    await expectProblem(await post(standard.id), 403, 'CONSOLE_ACCESS_REQUIRED');
    const own = await post(h.orgId);
    expect(own.status).not.toBe(403);
  });

  it('is refused on a standard org without membership', async () => {
    const h = await holder();
    const standard = await makeOrg(t.kit.f);
    const res = await members(standard.id, h.headers);
    expect(res.status).toBeGreaterThanOrEqual(403);
  });

  it('cannot list the platform orgs or create an org', async () => {
    const h = await holder();
    expect((await t.call('GET', '/orgs', h.headers)).status).toBe(403);
    expect(
      (await t.call('POST', '/orgs', h.headers, { name: 'X', slug: 'x-org', preset: 'legacy' }))
        .status,
    ).toBe(403);
  });

  it('is not given to a magic-link session of the same user', async () => {
    const h = await holder();
    const email = await makeSession(t.kit.f, {
      userId: h.user.id,
      roles: ['user', 'personal'],
      amr: 'magic_link',
    });
    const res = await members(h.orgId, email.headers);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code?: string }).code).not.toBe(undefined);
    expect(res.ok).toBe(false);
  });

  it('without the personal role, the same member is refused', async () => {
    const h = await holder();
    const plain = await makeSession(t.kit.f, { userId: h.user.id, roles: ['user'] });
    await expectProblem(await members(h.orgId, plain.headers), 403, 'CONSOLE_ACCESS_REQUIRED');
  });
});

describe('personal holder console (OIDC_CONSOLE_GROUP_REQUIRED off)', () => {
  it('opens their own personal org and no org they do not belong to', async () => {
    env().OIDC_CONSOLE_GROUP_REQUIRED = 'false';
    try {
      const h = await holder();
      expect((await members(h.orgId, h.headers)).status).toBe(200);
      const standard = await makeOrg(t.kit.f);
      expect((await members(standard.id, h.headers)).status).toBeGreaterThanOrEqual(403);
    } finally {
      env().OIDC_CONSOLE_GROUP_REQUIRED = 'true';
    }
  });
});
