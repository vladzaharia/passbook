import { env } from 'cloudflare:workers';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type Fixtures,
  fakeRateLimiter,
  fixtures,
  makeEnv,
  makeOrg,
  makeScanner,
  makeSession,
  makeUser,
  type SessionFixture,
} from '../../../../test/helpers/index.ts';
import { editAuditLog } from '../../../../test/helpers/triggers.ts';
import { ScreenPresetListSchema } from '../../../shared/contracts/scan-settings-presets.ts';
import { SettingsViewSchema } from '../../../shared/contracts/scan-settings-view.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { orgLayer } from '../scan/customer-settings-layers.ts';
import { customerSettingsHandler } from '../scan/customer-settings-view.ts';
import { kickScreen } from '../scan/live.ts';
import { scannerView } from '../scan/scanner-views.ts';
import { clearSettingsCache, getOrgSettings } from './service.ts';

vi.mock('../scan/live.ts', async (orig) => ({
  ...(await orig<typeof import('../scan/live.ts')>()),
  kickScreen: vi.fn(async () => undefined),
}));

let appEnv: AppEnv;
let fx: Fixtures;
let admin: SessionFixture;
let app: OpenAPIHono<AppBindings>;

const member = new Set<string>();
async function addMembership(orgId: string): Promise<void> {
  const invitationId = fx.ids.id();
  const now = fx.clock.now();
  const roles = JSON.stringify(['org_admin']);
  await run(
    appEnv.DB,
    `INSERT INTO org_invitations
      (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
    [invitationId, orgId, roles, fx.ids.token(), now, now + 3600_000, now, admin.userId],
  );
  await run(
    appEnv.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [fx.ids.id(), orgId, admin.userId, invitationId, roles, now],
  );
}
async function put(orgId: string, values: object) {
  if (!member.has(orgId)) {
    member.add(orgId);
    await addMembership(orgId);
  }
  return app.request(
    '/api/v1/settings',
    {
      method: 'PUT',
      headers: { ...admin.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ scope: `org:${orgId}`, values }),
    },
    appEnv,
  );
}

beforeAll(async () => {
  appEnv = await makeEnv({ RL_API_KEY: fakeRateLimiter({ limit: 1000 }) });
});
beforeEach(async () => {
  vi.mocked(kickScreen).mockClear();
  await run(env.DB, 'DELETE FROM settings');
  await editAuditLog(env.DB, 'DELETE FROM audit_log');
  clearSettingsCache(env.DB);
  fx = fixtures(appEnv);
  member.clear();
  admin = await makeSession(fx, { userId: (await makeUser(fx)).id });
  app = createApp({
    stores: {
      ...denyAllStores,
      sessions: createSessionStore(appEnv, fx.clock),
      apiKeys: createApiKeyStore(appEnv, fx.clock),
    },
    clock: fx.clock,
  });
});

describe('org customer screen keys', () => {
  it('stores each key and reads it back', async () => {
    const org = await makeOrg(fx);
    const res = await put(org.id, {
      'screen.customer.preset': 'split',
      'screen.customer.scenes': 'idle',
      'screen.customer.sound': true,
    });
    expect(res.status).toBe(200);
    const settings = await getOrgSettings(createServiceContext(appEnv), org.id);
    expect(settings['screen.customer.preset']).toBe('split');
    expect(settings['screen.customer.scenes']).toBe('idle');
    expect(settings['screen.customer.sound']).toBe(true);
  });

  it('refuses a value the schema does not know', async () => {
    const org = await makeOrg(fx);
    expect((await put(org.id, { 'screen.customer.scenes': 'wild' })).status).toBe(422);
  });

  it('an org write kicks every live screen of that org, an arrangement customer screen included', async () => {
    const org = await makeOrg(fx);
    const other = await makeOrg(fx);
    const a = await makeScanner(fx, { orgId: org.id, deviceRole: 'customer', kind: 'display' });
    const b = await makeScanner(fx, { orgId: org.id });
    await makeScanner(fx, {
      orgId: org.id,
      deviceRole: 'customer',
      kind: 'display',
      revoked: true,
    });
    await makeScanner(fx, { orgId: other.id, deviceRole: 'customer', kind: 'display' });
    expect((await put(org.id, { 'screen.customer.buddy': false })).status).toBe(200);
    const kicked = vi.mocked(kickScreen).mock.calls.map((call) => call[3]);
    expect(kicked.sort()).toEqual([a.id, b.id].sort());
    expect(vi.mocked(kickScreen).mock.calls.every((call) => call[1] === org.id)).toBe(true);
  });

  it('a kick that fails is logged and the committed write still answers 200', async () => {
    const org = await makeOrg(fx);
    const a = await makeScanner(fx, { orgId: org.id, deviceRole: 'customer', kind: 'display' });
    const b = await makeScanner(fx, { orgId: org.id, deviceRole: 'customer', kind: 'display' });
    vi.mocked(kickScreen).mockImplementation(async (_ctx, _org, _mode, id) => {
      if (id === a.id) throw new Error('hub down');
    });
    const res = await put(org.id, { 'screen.customer.preset': 'split' });
    expect(res.status).toBe(200);
    expect(
      vi
        .mocked(kickScreen)
        .mock.calls.map((call) => call[3])
        .sort(),
    ).toEqual([a.id, b.id].sort());
    const settings = await getOrgSettings(createServiceContext(appEnv), org.id);
    expect(settings['screen.customer.preset']).toBe('split');
    vi.mocked(kickScreen).mockImplementation(async () => undefined);
  });

  it('an unrelated org write kicks nothing', async () => {
    const org = await makeOrg(fx);
    await makeScanner(fx, { orgId: org.id, deviceRole: 'customer', kind: 'display' });
    expect((await put(org.id, { 'email.buddy': true })).status).toBe(200);
    expect(kickScreen).not.toHaveBeenCalled();
  });

  it('an unreadable stored value reads stricter, the rest still read', async () => {
    const org = await makeOrg(fx);
    const row = (key: string, value: string) =>
      run(
        env.DB,
        'INSERT INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, ?, ?, NULL, 1)',
        [`org:${org.id}`, key, value],
      );
    await row('screen.customer.preset', '"split"');
    await row('screen.customer.buddy', '"nope"');
    await row('screen.customer.readerEdge', '["x"]');
    await row('screen.customer.scenes', '5');
    expect(await orgLayer(createServiceContext(appEnv), org.id)).toEqual({
      preset: 'split',
      buddy: false,
      scenes: 'off',
    });
  });
});

describe('org defaults reach the screen', () => {
  const group = (view: { groups: { key: string }[] }, key: string) =>
    view.groups.find((g) => g.key === key) as { value: unknown; source: string } | undefined;

  it('a standalone screen with no session row gets its view at setup level, and none at device level', async () => {
    const org = await makeOrg(fx);
    const screen = await makeScanner(fx, {
      orgId: org.id,
      deviceRole: 'customer',
      kind: 'display',
    });
    await put(org.id, { 'screen.customer.preset': 'split' });
    const ctx = createServiceContext(appEnv);
    const view = await customerSettingsHandler.view(
      ctx,
      { orgId: org.id },
      { orgId: org.id, kind: 'customer', level: 'setup', deviceId: screen.id },
    );
    expect(group(view, 'preset')).toMatchObject({ value: 'split', source: 'org' });
    // The Console saves a standalone screen at setup level; the device write needs a session device row.
    await expect(
      customerSettingsHandler.view(
        ctx,
        { orgId: org.id },
        { orgId: org.id, kind: 'customer', level: 'device', deviceId: screen.id },
      ),
    ).rejects.toMatchObject({ code: 'SCANNING_DEVICE_NOT_FOUND' });
  });

  it('the screen the console serves carries the org default it does not set itself', async () => {
    const org = await makeOrg(fx);
    const bare = await makeScanner(fx, { orgId: org.id, deviceRole: 'customer', kind: 'display' });
    const own = await makeScanner(fx, {
      orgId: org.id,
      deviceRole: 'customer',
      kind: 'display',
      settings: { display: { customer: { readerEdge: 'top' } } },
    });
    await put(org.id, { 'screen.customer.readerEdge': 'left', 'screen.customer.preset': 'split' });
    const ctx = createServiceContext(appEnv);
    const customer = async (id: string) =>
      (await scannerView(ctx, id)).settings.display?.customer as Record<string, unknown>;
    expect(await customer(bare.id)).toMatchObject({ readerEdge: 'left', preset: 'split' });
    expect(await customer(own.id)).toMatchObject({ readerEdge: 'top', preset: 'split' });
  });

  it('SCREEN_SCENES_ENABLED unset or "1" plays scenes, "0" kills them', async () => {
    const org = await makeOrg(fx);
    await put(org.id, { 'screen.customer.scenes': 'lively' });
    const scenesWith = async (flag: string | undefined) => {
      const ctx = createServiceContext({ ...appEnv, SCREEN_SCENES_ENABLED: flag } as AppEnv);
      const view = await customerSettingsHandler.view(
        ctx,
        { orgId: org.id },
        { orgId: org.id, kind: 'customer', level: 'org' },
      );
      return group(view, 'scenes')?.value;
    };
    expect(await scenesWith(undefined)).toBe('lively');
    expect(await scenesWith('1')).toBe('lively');
    expect(await scenesWith('0')).toBe('off');
  });

  it('the kill switch turns scenes off on the screen the console serves', async () => {
    const org = await makeOrg(fx);
    const screen = await makeScanner(fx, {
      orgId: org.id,
      deviceRole: 'customer',
      kind: 'display',
    });
    await put(org.id, { 'screen.customer.scenes': 'lively', 'screen.customer.buddy': true });
    const scenes = async (flag: string | undefined) => {
      const ctx = createServiceContext({ ...appEnv, SCREEN_SCENES_ENABLED: flag } as AppEnv);
      const dto = await scannerView(ctx, screen.id);
      return (dto.settings.display?.customer as Record<string, unknown> | undefined)?.scenes;
    };
    expect(await scenes(undefined)).toBe('lively');
    expect(await scenes('1')).toBe('lively');
    expect(await scenes('0')).toBe('off');
  });

  it('view() answers a SettingsView at each level and presets() a valid list', async () => {
    const org = await makeOrg(fx);
    const screen = await makeScanner(fx, {
      orgId: org.id,
      deviceRole: 'customer',
      kind: 'display',
    });
    await run(
      appEnv.DB,
      `INSERT INTO scanning_sessions (id, org_id, mode, name, status, accepts, settings, time_zone,
         created_at, updated_at)
       VALUES ('view-session', ?, 'live', 'Door', 'active', '{"templateIds":[],"eventIds":[]}', '{}', 'UTC', 1, 1)`,
      [org.id],
    );
    const ctx = createServiceContext(appEnv);
    const queries = [
      { level: 'org' },
      { level: 'setup', deviceId: screen.id },
      { level: 'session', sessionId: 'view-session' },
    ] as const;
    for (const query of queries) {
      const view = await customerSettingsHandler.view(
        ctx,
        { orgId: org.id },
        { orgId: org.id, kind: 'customer', ...query },
      );
      expect(SettingsViewSchema.safeParse(view).success).toBe(true);
      expect(view.level).toBe(query.level);
    }
    for (const gallery of ['look', 'verdict_style', 'arrangement'] as const)
      expect(
        ScreenPresetListSchema.safeParse(customerSettingsHandler.presets(gallery)).success,
      ).toBe(true);
    expect(customerSettingsHandler.kind).toBe('customer');
  });
});
