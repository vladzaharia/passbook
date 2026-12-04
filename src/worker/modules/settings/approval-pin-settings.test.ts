import { env } from 'cloudflare:workers';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type Fixtures,
  fakeRateLimiter,
  fixtures,
  makeApiKey,
  makeEnv,
  makeOrg,
  makeSession,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { editAuditLog } from '../../../../test/helpers/triggers.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { all, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { clearSettingsCache } from './service.ts';

const HOUR = 3_600_000;
let appEnv: AppEnv;
let fx: Fixtures;
let app: OpenAPIHono<AppBindings>;

beforeAll(async () => {
  appEnv = await makeEnv({ RL_API_KEY: fakeRateLimiter({ limit: 1000 }) });
});
beforeEach(async () => {
  await run(env.DB, 'DELETE FROM settings');
  await editAuditLog(env.DB, 'DELETE FROM audit_log');
  clearSettingsCache(env.DB);
  fx = fixtures(appEnv);
  app = createApp({
    stores: {
      ...denyAllStores,
      sessions: createSessionStore(appEnv, fx.clock),
      apiKeys: createApiKeyStore(appEnv, fx.clock),
    },
    clock: fx.clock,
  });
});

const put = (headers: Record<string, string>, orgId: string, mode: string) =>
  app.request(
    '/api/v1/settings',
    {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ scope: `org:${orgId}`, values: { 'scan.approvalPin': mode } }),
    },
    appEnv,
  );

async function orgAdmin(stale: boolean) {
  const org = await makeOrg(fx);
  const user = await makeUser(fx);
  const s = await makeSession(fx, {
    userId: user.id,
    ...(stale ? { authTime: fx.clock.now() - 2 * HOUR } : {}),
  });
  const invitationId = fx.ids.id();
  const now = fx.clock.now();
  await run(
    appEnv.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
    [invitationId, org.id, '["org_admin"]', fx.ids.token(), now, now + HOUR, now, user.id],
  );
  await run(
    appEnv.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [fx.ids.id(), org.id, user.id, invitationId, '["org_admin"]', now],
  );
  return { org, headers: s.headers };
}

describe('scan.approvalPin setting', () => {
  it('needs a fresh sign-in', async () => {
    const a = await orgAdmin(true);
    const res = await put(a.headers, a.org.id, 'never');
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code?: string }).code).toBe('STEP_UP_REQUIRED');
  });

  it('is refused for an API key', async () => {
    const org = await makeOrg(fx);
    const key = await makeApiKey(fx, { orgId: org.id });
    const res = await put(key.headers, org.id, 'never');
    expect([401, 403]).toContain(res.status);
    expect(await all(env.DB, "SELECT 1 FROM settings WHERE key = 'scan.approvalPin'")).toEqual([]);
  });

  it('saves with a fresh sign-in and audits from and to', async () => {
    const a = await orgAdmin(false);
    expect((await put(a.headers, a.org.id, 'never')).status).toBe(200);
    expect((await put(a.headers, a.org.id, 'always')).status).toBe(200);
    const rows = await all<{ detail: string }>(
      env.DB,
      "SELECT detail FROM audit_log WHERE action = 'settings.update' AND org_id = ? ORDER BY id",
      [a.org.id],
    );
    const changes = rows.map((r) => JSON.parse(r.detail).changes['scan.approvalPin']);
    expect(changes).toEqual([
      { from: 'shared', to: 'never' },
      { from: 'never', to: 'always' },
    ]);
  });
});
