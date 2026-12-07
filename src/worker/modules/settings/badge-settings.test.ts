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
import type { AssuranceAction, AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { all, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { effectiveLevel, readBadgePolicy } from './badge-settings.ts';
import { clearSettingsCache, getOrgSettings } from './service.ts';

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

const put = (headers: Record<string, string>, orgId: string, values: Record<string, unknown>) =>
  app.request(
    '/api/v1/settings',
    {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ scope: `org:${orgId}`, values }),
    },
    appEnv,
  );

async function orgAdmin(stale: boolean, role = 'org_admin') {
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
    [invitationId, org.id, `["${role}"]`, fx.ids.token(), now, now + HOUR, now, user.id],
  );
  await run(
    appEnv.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [fx.ids.id(), org.id, user.id, invitationId, `["${role}"]`, now],
  );
  // Same user and org, a session with a fresh and one with an old sign-in.
  const fresh = await makeSession(fx, { userId: user.id });
  const stalled = await makeSession(fx, {
    userId: user.id,
    authTime: fx.clock.now() - 2 * HOUR,
  });
  return { org, headers: stale ? stalled.headers : fresh.headers, stale: stalled.headers, s };
}

const stepUpCode = async (res: Response) => ((await res.json()) as { code?: string }).code;
const auditChanges = async (orgId: string) =>
  (
    await all<{ detail: string }>(
      env.DB,
      "SELECT detail FROM audit_log WHERE action = 'settings.update' AND org_id = ? ORDER BY id",
      [orgId],
    )
  ).map((r) => JSON.parse(r.detail).changes as Record<string, { from: unknown; to: unknown }>);

describe('scan.badges.enabled', () => {
  it('needs a fresh step-up to turn on', async () => {
    const a = await orgAdmin(true);
    const res = await put(a.headers, a.org.id, { 'scan.badges.enabled': true });
    expect(res.status).toBe(403);
    expect(await stepUpCode(res)).toBe('STEP_UP_REQUIRED');
    expect(await all(env.DB, "SELECT 1 FROM settings WHERE key = 'scan.badges.enabled'")).toEqual(
      [],
    );
  });

  it('needs a fresh step-up to turn off, and audits both directions', async () => {
    const a = await orgAdmin(false);
    const on = await put(a.headers, a.org.id, { 'scan.badges.enabled': true });
    expect(on.status).toBe(200);
    expect(((await on.json()) as { warnings: { code: string }[] }).warnings[0]?.code).toBe(
      'BADGES_ON',
    );
    const stale = await put(a.stale, a.org.id, { 'scan.badges.enabled': false });
    expect(stale.status).toBe(403);
    expect(await stepUpCode(stale)).toBe('STEP_UP_REQUIRED');
    expect((await put(a.headers, a.org.id, { 'scan.badges.enabled': false })).status).toBe(200);
    expect((await auditChanges(a.org.id)).map((c) => c['scan.badges.enabled'])).toEqual([
      { from: false, to: true },
      { from: true, to: false },
    ]);
  });

  it('is refused for an API key', async () => {
    const org = await makeOrg(fx);
    const key = await makeApiKey(fx, { orgId: org.id });
    const res = await put(key.headers, org.id, { 'scan.badges.enabled': true });
    // Settings saves are session-only: a key is not a principal here at all.
    expect(res.status).toBe(401);
    expect(await all(env.DB, "SELECT 1 FROM settings WHERE key = 'scan.badges.enabled'")).toEqual(
      [],
    );
  });
});

describe('scan.levels', () => {
  it('lowering needs a step-up and warns on Low; raising needs none', async () => {
    const a = await orgAdmin(false);
    // Default sign-in minimum is medium: lowering to low without a fresh sign-in is refused.
    const refused = await put(a.stale, a.org.id, { 'scan.levels.signIn': 'low' });
    expect(refused.status).toBe(403);
    expect(await stepUpCode(refused)).toBe('STEP_UP_REQUIRED');

    const lowered = await put(a.headers, a.org.id, { 'scan.levels.signIn': 'low' });
    expect(lowered.status).toBe(200);
    const body = (await lowered.json()) as { warnings: { key: string; message: string }[] };
    expect(body.warnings).toEqual([
      {
        key: 'scan.levels.signIn',
        code: 'LEVEL_LOWERED_TO_LOW',
        message: 'Low lets a photo of a badge sign in and approve.',
      },
    ]);

    // Raising works with an old sign-in and carries no warning.
    const raised = await put(a.stale, a.org.id, { 'scan.levels.signIn': 'high' });
    expect(raised.status).toBe(200);
    expect(((await raised.json()) as { warnings?: unknown }).warnings).toBeUndefined();

    // Lowering high to medium needs a step-up but no Low warning.
    expect((await put(a.stale, a.org.id, { 'scan.levels.signIn': 'medium' })).status).toBe(403);
    const down = await put(a.headers, a.org.id, { 'scan.levels.signIn': 'medium' });
    expect(down.status).toBe(200);
    expect(((await down.json()) as { warnings?: unknown }).warnings).toBeUndefined();

    expect((await auditChanges(a.org.id)).map((c) => c['scan.levels.signIn'])).toEqual([
      { from: 'medium', to: 'low' },
      { from: 'low', to: 'high' },
      { from: 'high', to: 'medium' },
    ]);
  });

  it('refuses top for sign-in and approve, and stores nothing', async () => {
    const a = await orgAdmin(false);
    for (const key of ['scan.levels.signIn', 'scan.levels.approve']) {
      const res = await put(a.headers, a.org.id, { [key]: 'top' });
      expect(res.status).toBe(422);
      const body = (await res.json()) as {
        code?: string;
        issues?: { path: string; code?: string }[];
      };
      expect(body.code).toBe('SCAN_LEVEL_TOP_REFUSED');
      expect(body.issues?.map((i) => i.path)).toEqual([key]);
    }
    const rows = await all<{ key: string }>(
      env.DB,
      "SELECT key FROM settings WHERE key LIKE 'scan.levels.%'",
    );
    expect(rows).toEqual([]);
  });

  it('still reads a policy saved before top was refused', async () => {
    const a = await orgAdmin(false);
    await run(env.DB, 'INSERT INTO settings (scope, key, value, updated_at) VALUES (?, ?, ?, ?)', [
      `org:${a.org.id}`,
      'scan.levels.signIn',
      JSON.stringify('top'),
      fx.clock.now(),
    ]);
    clearSettingsCache(env.DB);
    const read = await readBadgePolicy(createServiceContext(appEnv), a.org.id);
    expect(read.policy.levels.signIn).toBe('top');
  });

  it('a key cannot lower a level', async () => {
    const org = await makeOrg(fx);
    const key = await makeApiKey(fx, { orgId: org.id });
    const lower = await put(key.headers, org.id, { 'scan.levels.approve': 'low' });
    expect(lower.status).toBe(401);
    expect(await all(env.DB, "SELECT 1 FROM settings WHERE key = 'scan.levels.approve'")).toEqual(
      [],
    );
  });

  it("a step-up answer never reveals another org's levels", async () => {
    const a = await orgAdmin(false);
    const other = await makeOrg(fx);
    // Lowering the other org's default would need a step-up; the caller has no access there.
    const res = await put(a.stale, other.id, { 'scan.levels.signIn': 'low' });
    expect(res.status).toBe(403);
    expect(await stepUpCode(res)).toBe('FORBIDDEN');
  });

  it('weakening the override rules needs a step-up; tightening does not', async () => {
    const a = await orgAdmin(false);
    expect((await put(a.stale, a.org.id, { 'scan.overrideFactor': 'dynamic' })).status).toBe(200);
    expect((await put(a.stale, a.org.id, { 'scan.overrideBudgetPerHour': 5 })).status).toBe(200);
    expect(
      (await put(a.stale, a.org.id, { 'scan.acceptedCodes': ['live', 'secure-nfc'] })).status,
    ).toBe(200);
    for (const values of [
      { 'scan.overrideFactor': 'any' },
      { 'scan.overrideBudgetPerHour': 30 },
      { 'scan.acceptedCodes': ['live', 'secure-nfc', 'print'] },
    ]) {
      const res = await put(a.stale, a.org.id, values);
      expect(res.status).toBe(403);
      expect(await stepUpCode(res)).toBe('STEP_UP_REQUIRED');
      expect((await put(a.headers, a.org.id, values)).status).toBe(200);
    }
    const changes = await auditChanges(a.org.id);
    expect(changes.at(-3)?.['scan.overrideFactor']).toEqual({ from: 'dynamic', to: 'any' });
    expect(changes.at(-2)?.['scan.overrideBudgetPerHour']).toEqual({ from: 5, to: 30 });
    expect(changes.at(-1)?.['scan.acceptedCodes']).toEqual({
      from: ['live', 'secure-nfc'],
      to: ['live', 'secure-nfc', 'print'],
    });
  });

  it('resetting to the default counts as the change it is', async () => {
    const a = await orgAdmin(false);
    expect((await put(a.headers, a.org.id, { 'scan.levels.approve': 'low' })).status).toBe(200);
    expect((await put(a.stale, a.org.id, { 'scan.levels.approve': null })).status).toBe(200);
    expect((await put(a.stale, a.org.id, { 'scan.levels.approve': 'high' })).status).toBe(200);
    const reset = await put(a.stale, a.org.id, { 'scan.levels.approve': null });
    expect(reset.status).toBe(403);
  });
});

describe('policy reads', () => {
  it('serves the policy over the API and the effective level is max(org, session)', async () => {
    const a = await orgAdmin(false);
    const ctx = createServiceContext(appEnv);
    const res = await app.request(
      `/api/v1/settings/badge-policy?orgId=${a.org.id}`,
      { headers: a.headers },
      appEnv,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      enabled: false,
      levels: { signIn: 'medium', approve: 'medium', access: 'low' },
      overrideFactor: 'any',
      overrideBudgetPerHour: 20,
    });
    const level = async (action: AssuranceAction, session?: AssuranceLevel) =>
      (await effectiveLevel(ctx, a.org.id, action, session)).level;
    expect(await level('signIn')).toBe('medium');
    expect(await level('signIn', 'high')).toBe('high');
    expect(await level('signIn', 'low')).toBe('medium');
    expect(await level('networkedApprove', 'low')).toBe('medium');

    await put(a.headers, a.org.id, { 'scan.levels.approve': 'high', 'scan.badges.enabled': true });
    expect(await level('networkedApprove', 'medium')).toBe('high');
    expect((await readBadgePolicy(ctx, a.org.id)).policy.enabled).toBe(true);
  });

  it('reads the stored row, never the settings cache, with the revision it was read at', async () => {
    const a = await orgAdmin(false);
    const ctx = createServiceContext(appEnv);
    await getOrgSettings(ctx, a.org.id); // warms the 5 s cache
    const before = await readBadgePolicy(ctx, a.org.id);
    // A change that does not go through PUT (and so clears no cache).
    await run(
      env.DB,
      "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.levels.signIn', '\"high\"', ?)",
      [`org:${a.org.id}`, fx.clock.now()],
    );
    const after = await readBadgePolicy(ctx, a.org.id);
    expect(after.policy.levels.signIn).toBe('high');
    expect(after.configRevision).toBeGreaterThan(before.configRevision);
    const eff = await effectiveLevel(ctx, a.org.id, 'signIn');
    expect(eff).toEqual({ level: 'high', configRevision: after.configRevision });
  });

  it("refuses another org's policy", async () => {
    const a = await orgAdmin(false);
    const other = await makeOrg(fx);
    const res = await app.request(
      `/api/v1/settings/badge-policy?orgId=${other.id}`,
      { headers: a.headers },
      appEnv,
    );
    expect(res.status).toBe(403);
  });
});

describe('save checks', () => {
  it('raising one key and lowering another still needs a step-up', async () => {
    const a = await orgAdmin(false);
    const res = await put(a.stale, a.org.id, {
      'scan.levels.signIn': 'high',
      'scan.levels.approve': 'low',
    });
    expect(res.status).toBe(403);
    expect(await stepUpCode(res)).toBe('STEP_UP_REQUIRED');
    expect(await all(env.DB, 'SELECT 1 FROM settings')).toEqual([]);
  });

  it('an org:read member is forbidden, not asked to step up', async () => {
    const a = await orgAdmin(true, 'read_only');
    const res = await put(a.headers, a.org.id, { 'scan.levels.signIn': 'low' });
    expect(res.status).toBe(403);
    expect(await stepUpCode(res)).toBe('FORBIDDEN');
    expect(await all(env.DB, 'SELECT 1 FROM settings')).toEqual([]);
  });

  it('wrong-type values are a 422 and store nothing', async () => {
    const a = await orgAdmin(false);
    for (const values of [
      { 'scan.overrideBudgetPerHour': '60' },
      { 'scan.levels.signIn': 'LOW' },
      { 'scan.badges.enabled': 'true' },
    ]) {
      const res = await put(a.headers, a.org.id, values);
      expect(res.status).toBe(422);
    }
    expect(await all(env.DB, 'SELECT 1 FROM settings')).toEqual([]);
    expect(await auditChanges(a.org.id)).toEqual([]);
  });

  it('records the step-up in the audit row', async () => {
    const a = await orgAdmin(false);
    expect((await put(a.headers, a.org.id, { 'scan.levels.signIn': 'low' })).status).toBe(200);
    expect((await put(a.headers, a.org.id, { 'scan.levels.signIn': 'high' })).status).toBe(200);
    const rows = await all<{ detail: string }>(
      env.DB,
      "SELECT detail FROM audit_log WHERE action = 'settings.update' AND org_id = ? ORDER BY id",
      [a.org.id],
    );
    expect(rows.map((r) => JSON.parse(r.detail).stepUp)).toEqual([true, undefined]);
  });

  it('a change between the step-up decision and the write fails, unaudited', async () => {
    const a = await orgAdmin(false);
    // Another save lands right after the decision's read: the write must fence on that read.
    let fired = false;
    const real = appEnv.DB;
    const DB = new Proxy(real, {
      get(target, prop) {
        if (prop === 'batch')
          return async (statements: D1PreparedStatement[]) => {
            const out = await target.batch(statements);
            const row = out[0]?.results[0] as Record<string, unknown> | undefined;
            if (!fired && row && 'config_revision' in row) {
              fired = true;
              await run(
                real,
                "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.levels.signIn', '\"high\"', ?)",
                [`org:${a.org.id}`, fx.clock.now()],
              );
            }
            return out;
          };
        const value = Reflect.get(target, prop);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const res = await app.request(
      '/api/v1/settings',
      {
        method: 'PUT',
        headers: { ...a.headers, 'content-type': 'application/json' },
        body: JSON.stringify({ scope: `org:${a.org.id}`, values: { 'scan.levels.signIn': 'low' } }),
      },
      { ...appEnv, DB },
    );
    expect(fired).toBe(true);
    expect(res.status).toBe(409);
    expect(await stepUpCode(res)).toBe('SETTINGS_CHANGED');
    expect(
      await all(env.DB, "SELECT value FROM settings WHERE key = 'scan.levels.signIn'"),
    ).toEqual([{ value: '"high"' }]);
    expect(await auditChanges(a.org.id)).toEqual([]);
  });
});
