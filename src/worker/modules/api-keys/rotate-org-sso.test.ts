import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey, makeSession } from '../../../../test/helpers/index.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import type { ApiKeyAuthority } from './access.ts';
import { f, h, member, org, setup, teardown } from './test-kit.ts';
import { rotateApiKey } from './service-rotate.ts';

beforeEach(setup);
afterEach(teardown);

const rotate = (headers: Record<string, string>, id: string) =>
  h.call(`/api/v1/api-keys/${id}/rotate`, {
    method: 'POST',
    headers,
    json: { orgId: org.id, overlapHours: 6 },
  });
const ssoKey = () =>
  makeApiKey(f(), {
    orgId: org.id,
    scopes: ['org:sso'],
    expiresAt: h.clock.now() + 30 * 86_400_000,
  });

describe('rotating an org:sso key', () => {
  it('is refused to an org sign-on session at the service, and asks the others for a recent sign-in', async () => {
    const { user, session, membershipId } = await member('org_admin');
    const key = await ssoKey();
    const authority: ApiKeyAuthority = {
      kind: 'session',
      orgId: org.id,
      orgAccessRevision: 0,
      userId: user.id,
      sessionId: 'sso-session',
      sessionRoles: ['user'],
      amr: 'org_sso',
      membershipId,
      roles: ['org_admin'],
      capability: 'integrations:manage',
      mode: 'live',
    };
    await expect(
      rotateApiKey(createServiceContext(h.env, { clock: f().clock }), authority, key.id, 24),
    ).rejects.toMatchObject({ code: 'ORG_SSO_SCOPE' });

    const stale = await makeSession(f(), { userId: user.id, authTime: h.clock.now() - 3_600_000 });
    await expectProblem(await rotate(stale.headers, key.id), 403, 'STEP_UP_REQUIRED');
    expect((await rotate(session.headers, key.id)).status).toBe(201);
  });

  it('keeps the live-key rule: a test-mode org:sso key is not rotated', async () => {
    const { session } = await member('org_admin');
    const key = await makeApiKey(f(), {
      orgId: org.id,
      scopes: ['org:sso'],
      mode: 'test',
      expiresAt: h.clock.now() + 30 * 86_400_000,
    });
    const res = await rotate({ ...session.headers, 'x-passbook-mode': 'test' }, key.id);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).not.toBe(201);
  });
});
