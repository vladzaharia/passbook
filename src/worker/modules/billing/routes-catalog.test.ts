import { beforeAll, describe, expect, it } from 'vitest';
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
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';

let env: AppEnv;
let fx: Fixtures;
let app: ReturnType<typeof createApp>;
let admin: SessionFixture;

const get = (path: string, headers: Record<string, string> = {}) =>
  app.request(path, { headers }, env);

async function platformKey(scopes: string[]) {
  const key = await makeApiKey(fx, {
    orgId: null,
    kind: 'platform',
    scopes,
    expiresAt: fx.clock.now() + 30 * 86_400_000,
    ipAllow: ['198.51.100.0/24'],
  });
  return { ...key.headers, 'cf-connecting-ip': '198.51.100.7' };
}

beforeAll(async () => {
  env = await makeEnv();
  fx = fixtures(env);
  admin = await makeSession(fx, { userId: (await makeUser(fx)).id, roles: ['admin', 'user'] });
  app = createApp({
    stores: {
      ...denyAllStores,
      sessions: createSessionStore(env, fx.clock),
      apiKeys: createApiKeyStore(env, fx.clock),
    },
    clock: fx.clock,
  });
}, 30_000);

describe('GET /api/v1/catalog', () => {
  it('answers without credentials with sellable rows only', async () => {
    const res = await get('/api/v1/catalog');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      version: number;
      plans: { id: string; sellable: boolean; quoted: boolean; quoteFloorMinor?: number }[];
      addons: { sellable: boolean }[];
      rows: { listed: boolean }[];
      switches?: unknown;
    };
    expect(body.version).toBe(1);
    expect(body.plans.map((p) => p.id)).toEqual([
      'trial',
      'starter',
      'standard',
      'business',
      'premium',
      'enterprise',
    ]);
    expect(body.plans.every((p) => 'quoteFloorMinor' in p)).toBe(false);
    expect(body.addons.length).toBeGreaterThan(0);
    expect(body.addons.every((a) => a.sellable)).toBe(true);
    expect(body.rows.every((r) => r.listed)).toBe(true);
    expect(body.switches).toBeUndefined();
    const text = JSON.stringify(body);
    expect(text).not.toContain('quoteFloor');
    const ent = body.plans.find((p) => p.id === 'enterprise') as unknown as Record<string, unknown>;
    expect(JSON.stringify(ent)).not.toContain('250000');
    expect(ent.monthlyMinor ?? null).toBeNull();
    expect(ent.yearlyMinor ?? null).toBeNull();
  });

  it('hides an unsellable add-on and an unlisted row', async () => {
    const before = (await (await get('/api/v1/catalog')).json()) as {
      addons: { id: string }[];
      rows: unknown[];
    };
    // A draft version is writable; the public read looks only at the latest published one, so edit through a copy.
    await run(
      env.DB,
      "INSERT INTO catalog_versions (version, status, doc_json, created_at) SELECT 2, 'draft', doc_json, created_at FROM catalog_versions WHERE version = 1",
      [],
    );
    for (const t of [
      'catalog_plans',
      'catalog_plan_values',
      'catalog_meters',
      'catalog_addons',
      'catalog_addon_plans',
      'catalog_event_passes',
      'catalog_rows',
      'catalog_switches',
    ])
      await run(
        env.DB,
        `INSERT INTO ${t} SELECT 2, ${(await colsAfterVersion(t)).join(', ')} FROM ${t} WHERE version = 1`,
        [],
      );
    await run(env.DB, 'UPDATE catalog_addons SET sellable = 0 WHERE version = 2 AND ord = 0', []);
    await run(
      env.DB,
      'UPDATE catalog_rows SET listed = 0 WHERE version = 2 AND ord = (SELECT min(ord) FROM catalog_rows WHERE version = 2 AND listed = 1)',
      [],
    );
    await run(
      env.DB,
      "UPDATE catalog_versions SET status = 'published', published_at = 2 WHERE version = 2",
      [],
    );
    const after = (await (await get('/api/v1/catalog')).json()) as {
      version: number;
      addons: { id: string }[];
      rows: unknown[];
    };
    expect(after.version).toBe(2);
    expect(after.addons).toHaveLength(before.addons.length - 1);
    expect(after.rows).toHaveLength(before.rows.length - 1);
  });
});

async function colsAfterVersion(table: string): Promise<string[]> {
  const { results } = await env.DB.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  return results.map((c) => c.name).filter((n) => n !== 'version');
}

describe('platform catalog routes', () => {
  it('serve a person, platform:catalog and platform:read', async () => {
    for (const headers of [
      admin.headers,
      await platformKey(['platform:catalog']),
      await platformKey(['platform:read']),
    ]) {
      expect((await get('/api/v1/platform/catalog/versions', headers)).status).toBe(200);
      const one = await get('/api/v1/platform/catalog/versions/1', headers);
      expect(one.status).toBe(200);
      const body = (await one.json()) as { planValues: Record<string, unknown>; status: string };
      expect(body.status).toBe('published');
      expect(Object.keys(body.planValues)).toContain('starter');
    }
  });

  it('pages versions by cursor', async () => {
    const page = async (q: string) =>
      (await (await get(`/api/v1/platform/catalog/versions${q}`, admin.headers)).json()) as {
        items: { version: number }[];
        nextCursor: string | null;
      };
    expect((await page('')).items.map((v) => v.version)).toContain(1);
    expect((await page('?cursor=1')).items).toEqual([]);
  });

  it('refuses another scope, an org key and an unknown version', async () => {
    await expectProblem(
      await get('/api/v1/platform/catalog/versions', await platformKey(['platform:groups'])),
      403,
      'MISSING_SCOPE',
    );
    const org = await makeOrg(fx);
    const orgKey = await makeApiKey(fx, { orgId: org.id, scopes: ['passes:read'] });
    await expectProblem(
      await get('/api/v1/platform/catalog/versions', orgKey.headers),
      403,
      'PLATFORM_KEY_REQUIRED',
    );
    await expectProblem(
      await get('/api/v1/platform/catalog/versions/999', admin.headers),
      404,
      'CATALOG_NOT_FOUND',
    );
    expect((await get('/api/v1/platform/catalog/versions')).status).toBe(401);
  });
});
