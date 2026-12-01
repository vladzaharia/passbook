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

let appEnv: AppEnv;
let fx: Fixtures;
let app: ReturnType<typeof createApp>;
let member: SessionFixture;
let _admin: SessionFixture;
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
  _admin = await makeSession(fx, { userId: (await makeUser(fx)).id, roles: ['admin', 'user'] });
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

const auditRows = async (id: string) =>
  (
    await first<{ n: number }>(
      env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'identity.retired' AND target_id = ?",
      [id],
    )
  )?.n;

describe('POST /identities/{id}/retire guards', () => {
  it('refuses an API key without identities:write with 403 and leaves the identity unchanged', async () => {
    const b = await brand(orgId, 'Guarded');
    await identity(`rg-${b}`, orgId, b);
    const before = await rowOf(`rg-${b}`);
    const key = await makeApiKey(fx, {
      orgId,
      scopes: ['identities:read', 'org:write'],
      expiresAt: fx.clock.now() + 30 * 86_400_000,
    });
    const res = await call(`/api/v1/identities/rg-${b}/retire`, key.headers, {
      confirm: 'Guarded',
    });
    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
    expect(await rowOf(`rg-${b}`)).toEqual(before);
    expect(await auditRows(`rg-${b}`)).toBe(0);
  });

  it('lets exactly one of two simultaneous retires win and answers the other IDENTITY_RETIRED', async () => {
    const b = await brand(orgId, 'Race');
    await identity(`rr-${b}`, orgId, b);
    const attempt = () =>
      call(`/api/v1/identities/rr-${b}/retire`, member.headers, { confirm: 'Race' });
    const [a, c] = await Promise.all([attempt(), attempt()]);
    const statuses = [a.status, c.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = a.status === 409 ? a : c;
    await expectProblem(loser, 409, 'IDENTITY_RETIRED');
    // BUG (repo-brand.ts:40): the audit guard matches `retired_at = at`, so a loser sharing the winner's timestamp
    // also writes an audit row. Expected one row.
    expect(await auditRows(`rr-${b}`)).toBe(1);
    const row = await rowOf(`rr-${b}`);
    expect(row?.issuing).toBe(0);
    expect(row?.retired_at).not.toBeNull();
  });
});
