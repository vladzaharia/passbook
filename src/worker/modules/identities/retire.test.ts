import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  type Fixtures,
  fixtures,
  makeApiKey,
  makeEnv,
  makeOrg,
  makeSession,
  makeUser,
  type SessionFixture,
} from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { startManagedIdentity } from './runs-service.ts';

let appEnv: AppEnv;
let fx: Fixtures;
let app: ReturnType<typeof createApp>;
let member: SessionFixture;
let admin: SessionFixture;
let orgId: string;
let n = 0;

const call = (path: string, headers: Record<string, string>, body?: unknown, method = 'POST') =>
  app.request(
    path,
    {
      method,
      headers: { ...headers, 'content-type': 'application/json', 'idempotency-key': `k-${++n}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    appEnv,
  );

const brand = async (org: string, name: string) => {
  const id = `rb-${++n}`;
  await run(
    env.DB,
    `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
     VALUES (?, ?, ?, '{}', 'active', 1, 1, 1)`,
    [id, org, name],
  );
  return id;
};

/** An org identity with a certificate; `retiredAt` makes it a retired one. */
const identity = async (id: string, org: string, brandId: string | null, retiredAt?: number) =>
  run(
    env.DB,
    `INSERT INTO signing_identities
       (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, is_default, created_at,
        provenance, rotation, cert_pem, brand_id, not_after, next_rotation_at, retired_at, issuing)
     VALUES (?, ?, ?, ?, 'TEAM123456', 'env', ?, 0, 1, 'managed', 'auto', 'PEM', ?, ?, 1, ?, ?)`,
    [
      id,
      org,
      `L ${id}`,
      `pass.test.${id}`,
      id.toUpperCase(),
      brandId,
      fx.clock.now() + 200 * 86_400_000,
      retiredAt ?? null,
      retiredAt === undefined ? 1 : 0,
    ],
  );

beforeAll(async () => {
  appEnv = await makeEnv();
});

beforeEach(async () => {
  fx = fixtures(appEnv);
  orgId = (await makeOrg(fx, { preset: 'premium' })).id;
  admin = await makeSession(fx, { userId: (await makeUser(fx)).id, roles: ['admin', 'user'] });
  const user = await makeUser(fx);
  member = await makeSession(fx, { userId: user.id });
  const invitationId = fx.ids.id();
  await run(
    env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, '["org_admin"]', ?, 1, 9e12, 1 FROM users WHERE id = ?`,
    [invitationId, orgId, fx.ids.token(), user.id],
  );
  await run(
    env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, '["org_admin"]', 1)`,
    [fx.ids.id(), orgId, user.id, invitationId],
  );
  app = createApp({
    stores: {
      ...denyAllStores,
      sessions: createSessionStore(appEnv, fx.clock),
      apiKeys: createApiKeyStore(appEnv, fx.clock),
    },
    clock: fx.clock,
  });
});

const rowOf = (id: string) =>
  first<{ retired_at: number | null; issuing: number }>(
    env.DB,
    'SELECT retired_at, issuing FROM signing_identities WHERE id = ?',
    [id],
  );

describe('POST /identities/{id}/retire', () => {
  it('retires for good: PATCH issuing true is refused and a new Apple start is BRAND_ID_RETIRED', async () => {
    const b = await brand(orgId, 'Kids Club');
    await identity(`ri-${b}`, orgId, b);
    const res = await call(`/api/v1/identities/ri-${b}/retire`, member.headers, {
      confirm: 'Kids Club',
    });
    expect(res.status).toBe(200);
    expect(await rowOf(`ri-${b}`)).toMatchObject({ issuing: 0 });
    expect((await rowOf(`ri-${b}`))?.retired_at).not.toBeNull();

    const patch = await call(
      `/api/v1/identities/ri-${b}`,
      admin.headers,
      { issuing: true },
      'PATCH',
    );
    await expectProblem(patch, 409, 'IDENTITY_RETIRED');
    await expectProblem(
      await call(`/api/v1/identities/ri-${b}/retire`, member.headers, { confirm: 'Kids Club' }),
      409,
      'IDENTITY_RETIRED',
    );
    const ctx = (await import('../../platform/service-context.ts')).createServiceContext(appEnv);
    await expect(
      startManagedIdentity(ctx, { type: 'system' } as never, orgId, undefined, b),
    ).rejects.toMatchObject({ code: 'BRAND_ID_RETIRED' });
  });

  it('needs the name, and another organization gets 404', async () => {
    const b = await brand(orgId, 'Kids Club');
    await identity(`rn-${b}`, orgId, b);
    await expectProblem(
      await call(`/api/v1/identities/rn-${b}/retire`, member.headers, { confirm: 'nope' }),
      422,
      'IDENTITY_RETIRE_CONFIRM',
    );
    const otherOrg = (await makeOrg(fx, { preset: 'premium' })).id;
    const key = await makeApiKey(fx, {
      orgId: otherOrg,
      scopes: ['identities:write'],
      expiresAt: fx.clock.now() + 30 * 86_400_000,
    });
    await expectProblem(
      await call(`/api/v1/identities/rn-${b}/retire`, key.headers, { confirm: 'Kids Club' }),
      404,
      'IDENTITY_NOT_FOUND',
    );
    expect((await rowOf(`rn-${b}`))?.retired_at).toBeNull();
  });

  it('works for a key holding identities:write and not for one without it', async () => {
    const b = await brand(orgId, 'Club');
    await identity(`rk-${b}`, orgId, b);
    const plain = await makeApiKey(fx, { orgId, scopes: ['org:write'] });
    await expectProblem(
      await call(`/api/v1/identities/rk-${b}/retire`, plain.headers, { confirm: 'Club' }),
      403,
      'MISSING_SCOPE',
    );
    const key = await makeApiKey(fx, {
      orgId,
      scopes: ['identities:write'],
      expiresAt: fx.clock.now() + 30 * 86_400_000,
    });
    expect(
      (await call(`/api/v1/identities/rk-${b}/retire`, key.headers, { confirm: 'Club' })).status,
    ).toBe(200);
  });
});
