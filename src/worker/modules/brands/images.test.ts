import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  type Fixtures,
  fixtures,
  makeEnv,
  makeOrg,
  makeSession,
  makeUser,
  type SessionFixture,
} from '../../../../test/helpers/index.ts';
import { setLimit } from '../../../../test/helpers/limits.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { orgBrandOf } from '../orgs/brand.ts';
import { brandingFiles } from '../orgs/branding-files.ts';
import { BRANDING_GC_GRACE_MS, sweepBrandingGc } from '../orgs/branding-gc.ts';
import { brandedOrg } from '../passes/brand-layer.ts';
import { readBranding } from '../passes/branding.ts';
import { getOrg, type PassOrg } from '../passes/repo-read-issuance.ts';
import { makePng } from '../templates/package/fixtures.ts';
import { getBrand } from './repo.ts';

let appEnv: AppEnv;
let fx: Fixtures;
let app: ReturnType<typeof createApp>;
let owner: SessionFixture;
let stale: SessionFixture;
let other: SessionFixture;
let orgId: string;
let otherOrg: string;

const b64 = (png: Uint8Array) => btoa(String.fromCharCode(...png));
const logo = { x3: b64(makePng(480, 150)) };
const icon = { x3: b64(makePng(114, 114)) };

async function member(org: string, userId: string) {
  const invitationId = fx.ids.id();
  const now = fx.clock.now();
  await run(
    appEnv.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, '["org_admin"]', ?, ?, ?, ?  FROM users WHERE id = ?`,
    [invitationId, org, fx.ids.token(), now, now + 3600_000, now, userId],
  );
  await run(
    appEnv.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, '["org_admin"]', ?)`,
    [fx.ids.id(), org, userId, invitationId, now],
  );
}

const call = (
  path: string,
  who: { headers: Record<string, string> },
  method: string,
  body?: unknown,
) =>
  app.request(
    path,
    {
      method,
      headers: {
        ...who.headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    appEnv,
  );

beforeAll(async () => {
  appEnv = await makeEnv();
});

beforeEach(async () => {
  fx = fixtures(appEnv);
  const user = await makeUser(fx);
  owner = await makeSession(fx, { userId: user.id });
  stale = await makeSession(fx, { userId: user.id, authTime: fx.clock.now() - 2 * 3600_000 });
  other = await makeSession(fx, { userId: (await makeUser(fx)).id });
  orgId = (await makeOrg(fx)).id;
  otherOrg = (await makeOrg(fx)).id;
  await member(orgId, user.id);
  await member(otherOrg, other.userId);
  await setLimit(env.DB, orgId, 'identity.managed', null);
  app = createApp({
    stores: {
      ...denyAllStores,
      sessions: createSessionStore(appEnv, fx.clock),
      apiKeys: createApiKeyStore(appEnv, fx.clock),
    },
    clock: fx.clock,
  });
});

const make = (who: { headers: Record<string, string> }) =>
  call(`/api/v1/orgs/${orgId}/brands`, who, 'POST', { name: 'Kids' });

describe('step-up on brand create', () => {
  it('refuses a session without a fresh step-up, and creates with one', async () => {
    await expectProblem(await make(stale), 403, 'STEP_UP_REQUIRED');
    expect((await make(owner)).status).toBe(201);
  });
});

describe('brand logo and icon', () => {
  const brandPath = async () => {
    const brand = (await (await make(owner)).json()) as { id: string };
    return `/api/v1/orgs/${orgId}/brands/${brand.id}`;
  };

  it('stores, serves, exposes, replaces and clears an image, with audit rows', async () => {
    const path = await brandPath();
    const res = await call(`${path}/branding/logo`, owner, 'PUT', logo);
    expect(res.status).toBe(200);
    const dto = (await res.json()) as { logoUrl: string | null; iconUrl: string | null };
    expect(dto.logoUrl).toContain(`${path}/branding/logo/3x`);
    expect(dto.iconUrl).toBeNull();
    const file = await call(`${path}/branding/logo/3x`, owner, 'GET');
    expect(file.headers.get('content-type')).toBe('image/png');
    const keys = async () => (await env.BUCKET.list({ prefix: `orgs/${orgId}/brands/` })).objects;
    const first = await keys();
    expect(first.length).toBeGreaterThan(0);
    await call(`${path}/branding/logo`, owner, 'PUT', logo);
    expect((await keys()).map((o) => o.key)).toEqual(
      expect.arrayContaining(first.map((o) => o.key)),
    );
    expect((await call(`${path}/branding/icon`, owner, 'PUT', icon)).status).toBe(200);
    const cleared = await call(`${path}/branding/logo`, owner, 'DELETE');
    expect(((await cleared.json()) as { logoUrl: unknown }).logoUrl).toBeNull();
    await expectProblem(
      await call(`${path}/branding/logo/3x`, owner, 'GET'),
      404,
      'IMAGE_NOT_FOUND',
    );
    const audit = await env.DB.prepare(
      'SELECT action FROM audit_log WHERE org_id = ? AND target_id = ? ORDER BY id',
    )
      .bind(orgId, path.split('/').at(-1))
      .all<{ action: string }>();
    expect(audit.results.map((r) => r.action)).toEqual([
      'brand.created',
      'brand.updated',
      'brand.updated',
      'brand.updated',
      'brand.updated',
    ]);
  });

  it('lets an archived brand lose its logo, but not gain one; a replaced logo has a new public path', async () => {
    const path = await brandPath();
    const id = path.split('/').at(-1) as string;
    const ctx = createServiceContext(appEnv);
    const publicPath = async () => (await orgBrandOf(ctx, orgId, id)).logo?.path;
    await call(`${path}/branding/logo`, owner, 'PUT', logo);
    const first = await publicPath();
    await call(`${path}/branding/logo`, owner, 'PUT', { x3: b64(makePng(240, 75)) });
    const second = await publicPath();
    expect(first).toBeTruthy();
    expect(second).not.toBe(first);
    await run(appEnv.DB, "UPDATE brands SET status = 'archived' WHERE id = ?", [id]);
    await expectProblem(
      await call(`${path}/branding/logo`, owner, 'PUT', logo),
      409,
      'BRAND_CHANGED',
    );
    const gone = await call(`${path}/branding/logo`, owner, 'DELETE');
    expect(gone.status).toBe(200);
    expect(((await gone.json()) as { logoUrl: unknown }).logoUrl).toBeNull();
  });

  it('keeps replaced and cleared objects until the grace period ends', async () => {
    const path = await brandPath();
    const keys = async () =>
      (await env.BUCKET.list({ prefix: `orgs/${orgId}/brands/` })).objects.map((o) => o.key);
    const sweep = () => sweepBrandingGc(createServiceContext(appEnv, { clock: fx.clock }));
    await call(`${path}/branding/logo`, owner, 'PUT', logo);
    const old = await keys();
    await call(`${path}/branding/logo`, owner, 'PUT', logo);
    const current = (await keys()).filter((k) => !old.includes(k));
    expect(current.length).toBeGreaterThan(0);

    fx.clock.advance(BRANDING_GC_GRACE_MS - 1);
    await sweep();
    expect(await keys()).toEqual(expect.arrayContaining(old));
    fx.clock.advance(1);
    await sweep();
    expect(await keys()).toEqual(current.sort());

    const fresh = await makeSession(fx, { userId: owner.userId });
    await call(`${path}/branding/logo`, fresh, 'DELETE');
    expect(await keys()).toEqual(current.sort());
    fx.clock.advance(BRANDING_GC_GRACE_MS - 1);
    await sweep();
    expect(await keys()).toEqual(current.sort());
    fx.clock.advance(1);
    await sweep();
    expect(await keys()).toEqual([]);
  });

  it('survives a look edit: public route, admin download and pass build', async () => {
    const path = await brandPath();
    const brandId = path.split('/').at(-1) as string;
    const put = (await (await call(`${path}/branding/logo`, owner, 'PUT', logo)).json()) as {
      revision: number;
    };
    const edited = await call(path, owner, 'PATCH', {
      branding: { accent: '#112233' },
      expectedRevision: put.revision,
    });
    expect(((await edited.json()) as { logoUrl: unknown }).logoUrl).not.toBeNull();
    const row = await getBrand(env.DB, orgId, brandId);
    const stored = JSON.parse(row?.branding ?? '{}') as { logo: { sha: string } };
    expect(JSON.parse(row?.branding ?? '{}').logo.storageVersion).toMatch(/^[0-9a-f]{64}$/);
    const pub = await app.request(`/brand/${orgId}/${brandId}/${stored.logo.sha}.png`, {}, appEnv);
    expect(pub.status).toBe(200);
    expect((await call(`${path}/branding/logo/3x`, owner, 'GET')).status).toBe(200);
    const org = await getOrg(env.DB, orgId);
    const built = await brandedOrg(env.DB, org as PassOrg, brandId);
    const files = await brandingFiles(env.BUCKET, orgId, readBranding(built.branding).images);
    expect(files.find((f) => f.name === 'logo@3x.png')?.r2Key).toContain(`/brands/${brandId}/`);
  });

  it('refuses wrong-type and wrong-size uploads', async () => {
    const path = await brandPath();
    const bad = (x3: string) => call(`${path}/branding/logo`, owner, 'PUT', { x3 });
    expect((await bad(btoa('not a png'))).status).toBe(422);
    expect((await bad(b64(makePng(2000, 2000)))).status).toBe(422);
    expect((await bad(b64(makePng(600, 150)))).status).toBe(422);
    expect(
      (await call(`${path}/branding/logo`, owner, 'PUT', { x3: 'x'.repeat(600_000) })).status,
    ).toBe(413);
  });

  it('answers 404 for a brand of another org, and refuses an unrelated member', async () => {
    const path = await brandPath();
    const res = await call(
      `/api/v1/orgs/${otherOrg}/brands/${path.split('/').at(-1)}/branding/logo`,
      other,
      'PUT',
      logo,
    );
    await expectProblem(res, 404, 'BRAND_NOT_FOUND');
    expect((await call(`${path}/branding/logo`, other, 'PUT', logo)).status).toBe(403);
  });
});
