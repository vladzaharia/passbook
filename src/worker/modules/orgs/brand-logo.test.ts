import { beforeAll, describe, expect, it } from 'vitest';
import { setLimit } from '../../../../test/helpers/limits.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { makePng } from '../templates/package/fixtures.ts';
import { type Api, setupApi } from '../webhooks/api-test-fixtures.ts';
import { orgBrandOf } from './brand.ts';

let api: Api;
let orgId: string;
let admin: Record<string, string>;

beforeAll(async () => {
  api = await setupApi();
  orgId = api.rig.orgId;
  admin = await api.member(['org_admin']);
  await setLimit(api.rig.db, orgId, 'identity.managed', null);
});

const b64 = (png: Uint8Array) => btoa(String.fromCharCode(...png));
const ctx = () => createServiceContext(api.rig.kit.env, { clock: api.rig.kit.clock });

async function fetchAsset(path: string): Promise<Response> {
  const { createApp } = await import('../../app.ts');
  const { denyAllStores } = await import('../../platform/auth.ts');
  const app = createApp({ stores: denyAllStores, clock: api.rig.kit.clock });
  const stub = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} };
  return app.request(
    `https://wallet.test${path}`,
    {},
    api.rig.kit.env,
    stub as unknown as ExecutionContext,
  );
}

describe('brand logo on holder pages', () => {
  it('shows the brand logo when it has one, else the org logo, and serves only the brand logo it shows', async () => {
    const orgPng = makePng(300, 80);
    const orgSha = await sha256Hex(orgPng);
    expect(
      (await api.call('PUT', `/api/v1/brand/web-logo?orgId=${orgId}`, { png: b64(orgPng) }, admin))
        .status,
    ).toBe(200);

    const created = await api.call('POST', `/api/v1/orgs/${orgId}/brands`, { name: 'Kids' }, admin);
    expect(created.status).toBe(201);
    const brandId = created.json.id as string;

    // No logo of its own: the org's, under the brand's name.
    const before = await orgBrandOf(ctx(), orgId, brandId);
    expect(before.name).toBe('Kids');
    expect(before.logo?.path).toBe(`/brand/${orgId}/${orgSha}.png`);

    const png = makePng(480, 150);
    const sha = await sha256Hex(png);
    const put = await api.call(
      'PUT',
      `/api/v1/orgs/${orgId}/brands/${brandId}/branding/logo`,
      { x3: b64(png) },
      admin,
    );
    expect(put.status).toBe(200);

    const brand = await orgBrandOf(ctx(), orgId, brandId);
    expect(brand.logo).toEqual({ path: `/brand/${orgId}/${brandId}/${sha}.png`, w: 480, h: 150 });
    // The org itself keeps its own logo.
    expect((await orgBrandOf(ctx(), orgId)).logo?.path).toBe(`/brand/${orgId}/${orgSha}.png`);

    const raw = await fetchAsset(`/brand/${orgId}/${brandId}/${sha}.png`);
    expect(raw.status).toBe(200);
    expect(raw.headers.get('content-type')).toBe('image/png');
    expect(raw.headers.get('cache-control')).toContain('immutable');
    expect(new Uint8Array(await raw.arrayBuffer())).toEqual(png);

    // Another digest, brand or org names nothing.
    expect((await fetchAsset(`/brand/${orgId}/${brandId}/${'0'.repeat(64)}.png`)).status).toBe(404);
    expect((await fetchAsset(`/brand/${orgId}/${orgId}/${sha}.png`)).status).toBe(404);
    expect((await fetchAsset(`/brand/${brandId}/${brandId}/${sha}.png`)).status).toBe(404);
  });
});
