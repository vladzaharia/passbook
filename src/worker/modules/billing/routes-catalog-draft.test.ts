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
import type { Actor } from '../../platform/actor.ts';
import { denyAllStores } from '../../platform/auth.ts';
import type { AppEnv } from '../../platform/env.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { patchDraftRows } from './repo-catalog-draft.ts';

let env: AppEnv;
let fx: Fixtures;
let app: ReturnType<typeof createApp>;
let admin: SessionFixture;

const BASE = '/api/v1/platform/catalog/versions';
const send = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(
    path,
    {
      method,
      headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    },
    env,
  );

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

describe('catalog drafts', () => {
  let version = 0;
  let etag = '';

  it('lets one of two concurrent creates open a draft', async () => {
    const [a, b] = await Promise.all([
      send('POST', BASE, admin.headers),
      send('POST', BASE, admin.headers),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    await expectProblem(a.status === 409 ? a : b, 409, 'CATALOG_DRAFT_EXISTS');
    const won = (await (a.status === 201 ? a : b).json()) as { version: number; etag: string };
    ({ version, etag } = won);
  });

  it('refuses a second draft', async () => {
    await expectProblem(await send('POST', BASE, admin.headers), 409, 'CATALOG_DRAFT_EXISTS');
  });

  it('diffs a fresh draft to nothing', async () => {
    const res = await send('GET', `${BASE}/${version}/diff?against=current`, admin.headers);
    expect(await res.json()).toEqual({ version, against: 1, changes: [] });
  });

  it('edits with If-Match and lists only the changed cells', async () => {
    const res = await send(
      'PATCH',
      `${BASE}/${version}`,
      { ...admin.headers, 'if-match': etag },
      {
        plans: { starter: { monthlyMinor: 2900 } },
        planValues: { starter: { 'api.keys': 7 } },
      },
    );
    expect(res.status).toBe(200);
    const next = (await res.json()) as {
      etag: string;
      plans: { id: string; monthlyMinor: number }[];
    };
    expect(next.etag).not.toBe(etag);
    expect(next.plans.find((p) => p.id === 'starter')?.monthlyMinor).toBe(2900);
    const diff = (await (
      await send('GET', `${BASE}/${version}/diff?against=current`, admin.headers)
    ).json()) as { changes: { path: string; before: unknown; after: unknown }[] };
    expect(diff.changes.map((c) => c.path)).toEqual([
      'planValues.starter.api.keys',
      'plans.starter.monthlyMinor',
    ]);
    expect(diff.changes[1]).toMatchObject({ after: 2900 });
    etag = next.etag;
  });

  it('writes No limit, removes a value, and refuses bad keys and values', async () => {
    const get = async () => {
      const res = await send('GET', `${BASE}/${version}`, admin.headers);
      const body = (await res.json()) as {
        etag: string;
        planValues: Record<string, Record<string, unknown>>;
      };
      expect(body.etag).toBe(res.headers.get('etag'));
      return body;
    };
    const patch = async (body: unknown) =>
      send(
        'PATCH',
        `${BASE}/${version}`,
        { ...admin.headers, 'if-match': (await get()).etag },
        body,
      );
    expect((await patch({ planValues: { starter: { 'api.keys': null } } })).status).toBe(200);
    expect((await get()).planValues.starter).toHaveProperty('api.keys', null);
    expect((await patch({ removeValues: { starter: ['api.keys'] } })).status).toBe(200);
    expect((await get()).planValues.starter).not.toHaveProperty('api.keys');
    for (const bad of [
      { planValues: { starter: { 'no.such.key': 1 } } },
      { planValues: { starter: { 'api.keys': 'many' } } },
      { planValues: { starter: { 'api.keys': 3, 'wallet.google': null } } },
      { removeValues: { starter: ['no.such.key'] } },
    ])
      await expectProblem(await patch(bad), 422, 'CATALOG_PATCH_INVALID');
    const last = await get();
    expect(last.planValues.starter).not.toHaveProperty('api.keys');
    etag = last.etag;
  });

  it('reports each problem as a structured issue with a JSON Pointer path', async () => {
    const issues = async (body: unknown) => {
      const cur = await send('GET', `${BASE}/${version}`, admin.headers);
      const res = await send(
        'PATCH',
        `${BASE}/${version}`,
        { ...admin.headers, 'if-match': ((await cur.json()) as { etag: string }).etag },
        body,
      );
      expect(res.status).toBe(422);
      return ((await res.json()) as { issues: unknown[] }).issues;
    };
    expect(await issues({ planValues: { starter: { 'no.such': 1 } } })).toEqual([
      { path: '/planValues/starter/no.such', message: 'Not an entitlement.', code: 'unknown_key' },
    ]);
    expect(await issues({ removeValues: { starter: ['nope'] } })).toEqual([
      { path: '/removeValues/starter/nope', message: 'Not an entitlement.', code: 'unknown_key' },
    ]);
    expect(await issues({ planValues: { starter: { 'wallet.google': null } } })).toEqual([
      {
        path: '/planValues/starter/wallet.google',
        message: 'No limit only applies to limits.',
        code: 'null_not_allowed',
      },
    ]);
    expect(await issues({ planValues: { starter: { 'api.rateTier': 'zzz' } } })).toEqual([
      {
        path: '/planValues/starter/api.rateTier',
        message: 'Not a valid value for this entitlement.',
        code: 'invalid_value',
      },
    ]);
    expect(
      await issues({
        planValues: { starter: { 'api.keys': 3 } },
        removeValues: { starter: ['api.keys'] },
      }),
    ).toEqual([
      {
        path: '/planValues/starter/api.keys',
        message: 'Set and removed in one patch.',
        code: 'set_and_removed',
      },
    ]);
    expect(
      await issues({
        planValues: { starter: { 'a/b~c': 1, 'api.keys': 'many' } },
        removeValues: { starter: ['gone'] },
      }),
    ).toEqual([
      { path: '/planValues/starter/a~1b~0c', message: 'Not an entitlement.', code: 'unknown_key' },
      {
        path: '/planValues/starter/api.keys',
        message: 'Not a valid value for this entitlement.',
        code: 'invalid_value',
      },
      { path: '/removeValues/starter/gone', message: 'Not an entitlement.', code: 'unknown_key' },
    ]);
    expect(
      await issues({
        planValues: { nope: { 'api.keys': 1 } },
        meters: { starter: { bogus: null } },
        rows: [{ ord: 9999 }, { ord: 0, cells: { zz: { kind: 'text' } } }],
      }),
    ).toEqual([
      { path: '/planValues/nope', message: 'Unknown plan.', code: 'unknown' },
      { path: '/meters/starter/bogus', message: 'Unknown meter.', code: 'unknown' },
      { path: '/rows/0', message: 'Unknown row.', code: 'unknown' },
      { path: '/rows/1/cells/zz', message: 'Unknown cell plan.', code: 'unknown' },
    ]);
  });

  it('lets one of two concurrent saves from the same etag land', async () => {
    const save = (name: string) =>
      send(
        'PATCH',
        `${BASE}/${version}`,
        { ...admin.headers, 'if-match': etag },
        { plans: { starter: { name } } },
      );
    const [a, b] = await Promise.all([save('Race A'), save('Race B')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const lost = a.status === 409 ? a : b;
    await expectProblem(lost, 409, 'CATALOG_VERSION_CONFLICT');
    const won = a.status === 200 ? a : b;
    etag = ((await won.json()) as { etag: string }).etag;
  });

  it('answers 409 to a stale If-Match and 428 to none', async () => {
    const stale = await send(
      'PATCH',
      `${BASE}/${version}`,
      { ...admin.headers, 'if-match': '"old"' },
      {
        plans: { starter: { name: 'X' } },
      },
    );
    await expectProblem(stale, 409, 'CATALOG_VERSION_CONFLICT');
    await expectProblem(
      await send('PATCH', `${BASE}/${version}`, admin.headers, { plans: {} }),
      428,
      'IF_MATCH_REQUIRED',
    );
  });

  it('refuses an unknown plan and a published version', async () => {
    await expectProblem(
      await send(
        'PATCH',
        `${BASE}/${version}`,
        { ...admin.headers, 'if-match': etag },
        {
          plans: { nope: { name: 'X' } },
        },
      ),
      422,
      'CATALOG_PATCH_UNKNOWN',
    );
    await expectProblem(
      await send('PATCH', `${BASE}/1`, { ...admin.headers, 'if-match': '"x"' }, { plans: {} }),
      409,
      'CATALOG_NOT_DRAFT',
    );
  });

  it('refuses a save that lands on a version no longer a draft with a 409', async () => {
    const row = await env.DB.prepare(
      'SELECT doc_json FROM catalog_versions WHERE version = 1',
    ).first<{
      doc_json: string;
    }>();
    const principal = {
      kind: 'platform',
      userId: admin.userId,
      sessionIdHash: await sha256Hex(admin.cookieValue),
    } as const;
    const lost = patchDraftRows(
      createServiceContext(env, { clock: fx.clock }),
      { principal, checks: [] } as unknown as Actor,
      1,
      row?.doc_json ?? '',
      { plans: { starter: { name: 'Late' } } },
      {} as never,
    );
    await expect(lost).rejects.toMatchObject({ code: 'CATALOG_VERSION_CONFLICT' });
  });

  it('returns the failing rule when a draft breaks one', async () => {
    const ok = (await (
      await send('POST', `${BASE}/${version}/validate`, admin.headers)
    ).json()) as { valid: boolean; violations: { rule: string }[] };
    expect(ok.valid).toBe(true);
    const detail = (await (await send('GET', `${BASE}/${version}`, admin.headers)).json()) as {
      plans: { id: string; annualMinor: number | null }[];
    };
    const tag = (await send('GET', `${BASE}/${version}`, admin.headers)).headers.get('etag') ?? '';
    await send(
      'PATCH',
      `${BASE}/${version}`,
      { ...admin.headers, 'if-match': tag },
      {
        plans: { starter: { annualMinor: 1 } },
      },
    );
    expect(detail.plans.length).toBeGreaterThan(0);
    const bad = (await (
      await send('POST', `${BASE}/${version}/validate`, admin.headers)
    ).json()) as { violations: { rule: string; severity: string; message: string }[] };
    expect(bad.violations.map((v) => v.rule)).toContain('annual-ten-times');
  });

  it('is for platform keys with platform:catalog only', async () => {
    const own = await platformKey(['platform:catalog']);
    expect((await send('POST', `${BASE}/${version}/validate`, own)).status).toBe(200);
    await expectProblem(
      await send('POST', `${BASE}/${version}/validate`, await platformKey(['platform:read'])),
      403,
      'MISSING_SCOPE',
    );
    const org = await makeOrg(fx);
    const orgKey = await makeApiKey(fx, { orgId: org.id, scopes: ['passes:read'] });
    await expectProblem(await send('POST', BASE, orgKey.headers), 403, 'PLATFORM_KEY_REQUIRED');
    expect((await send('POST', BASE, {})).status).toBe(401);
  });
});
