import { beforeAll, describe, expect, it } from 'vitest';
import type { PassSetup, PassSetupResult } from '../../../shared/contracts/pass-setup.ts';
import { run } from '../../platform/db.ts';
import { type Api, setupApi } from '../webhooks/api-test-fixtures.ts';

let api: Api;
let orgId: string;
let admin: Record<string, string>;

beforeAll(async () => {
  api = await setupApi();
  orgId = api.rig.orgId;
  admin = await api.member(['org_admin']);
});

async function seedBrand(id: string, branding: object = {}, name = 'Kids Club') {
  await run(
    api.rig.db,
    `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', 1, 1, 1)`,
    [id, orgId, name, JSON.stringify(branding)],
  );
}
const url = (brandId?: string, dry = false) =>
  `/api/v1/orgs/${orgId}/pass-setup${brandId || dry ? '?' : ''}${[
    brandId ? `brandId=${brandId}` : '',
    dry ? 'dryRun=true' : '',
  ]
    .filter(Boolean)
    .join('&')}`;
const read = async (brandId?: string) => {
  const res = await api.call('GET', url(brandId), undefined, admin);
  return { ...res, view: res.json as PassSetup };
};
const patch = (brandId: string, body: object, dry = false) =>
  api.call('PATCH', url(brandId, dry), body, admin);

describe('pass-setup?brandId=', () => {
  it('a brand override shows source brand; the rest stays the org’s', async () => {
    await seedBrand('brand_a', { accent: '#112233', supportEmail: 'kids@example.com' });
    const { status, view } = await read('brand_a');
    expect(status).toBe(200);
    expect(view.brand.name).toEqual({ value: 'Kids Club', source: 'brand' });
    expect(view.brand.accent).toEqual({ value: '#112233', source: 'brand' });
    expect(view.brand.support.email).toEqual({ value: 'kids@example.com', source: 'brand' });
    expect(view.brand.support.url.source).not.toBe('brand');
    expect(view.brand.passColors.source).not.toBe('brand');
  });

  it('clearing an override inherits the organization', async () => {
    await seedBrand('brand_b', { accent: '#112233' });
    const before = await read('brand_b');
    const res = await patch('brand_b', {
      expectedRevision: before.view.revision,
      brand: { accent: null },
    });
    expect(res.status).toBe(200);
    const result = res.json as PassSetupResult;
    expect(result.diff).toEqual([{ field: 'brand.accent', before: '#112233', after: null }]);
    expect(result.view.brand.accent.source).not.toBe('brand');
    expect((await read('brand_b')).view.brand.accent.source).not.toBe('brand');
  });

  it('a save sets the override and bumps the revision; a dry run writes nothing', async () => {
    await seedBrand('brand_c');
    const before = await read('brand_c');
    const body = { expectedRevision: before.view.revision, brand: { accent: '#445566' } };
    const dry = await patch('brand_c', body, true);
    expect(dry.status).toBe(200);
    expect((dry.json as PassSetupResult).view.brand.accent.source).toBe('brand');
    expect((await read('brand_c')).view.brand.accent.source).not.toBe('brand');
    const res = await patch('brand_c', body);
    expect(res.status).toBe(200);
    const after = await read('brand_c');
    expect(after.view.brand.accent).toEqual({ value: '#445566', source: 'brand' });
    expect(after.view.revision).not.toBe(before.view.revision);
  });

  it('a stale revision is a 409', async () => {
    await seedBrand('brand_d');
    const res = await patch('brand_d', { expectedRevision: 'stale', brand: { accent: '#445566' } });
    expect(res.status).toBe(409);
  });

  it('refuses channels and org-only fields on a brand; an unknown brand is 404', async () => {
    await seedBrand('brand_e');
    const { view } = await read('brand_e');
    const rev = view.revision;
    expect(
      (await patch('brand_e', { expectedRevision: rev, channels: { paper: 'blocked' } })).status,
    ).toBe(422);
    expect(
      (await patch('brand_e', { expectedRevision: rev, brand: { mark: 'full' } })).status,
    ).toBe(422);
    expect((await read('missing')).status).toBe(404);
    expect(
      (await patch('missing', { expectedRevision: rev, brand: { accent: null } })).status,
    ).toBe(404);
  });

  it('the org response is unchanged by brands', async () => {
    const before = await api.call('GET', url(), undefined, admin);
    await seedBrand('brand_f', { accent: '#778899' });
    const after = await api.call('GET', url(), undefined, admin);
    expect(JSON.stringify(after.json)).toBe(JSON.stringify(before.json));
    expect(JSON.stringify(after.json)).not.toContain('"source":"brand"');
  });
});
