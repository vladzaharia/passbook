import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fixtures,
  makeOrg,
  makePass,
  makeTemplate,
  makeUser,
  withoutTrigger,
} from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import { listMyPasses } from './service.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

const SHA = 'a'.repeat(64);

describe('holder pass DTO brand', () => {
  it('has no brand for an org pass, and the brand name and logo for a brand pass', async () => {
    const f = fixtures(h.env, h.clock);
    const user = await makeUser(f);
    const org = await makeOrg(f, { name: 'Acme' });
    await run(h.env.DB, `UPDATE orgs SET branding = ? WHERE id = ?`, [
      JSON.stringify({ web: { sha: 'b'.repeat(64), w: 400, h: 100 } }),
      org.id,
    ]);
    const brandId = f.ids.id();
    await run(
      h.env.DB,
      `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
       VALUES (?, ?, 'Acme Kids', ?, 'active', 1, 1, 1)`,
      [
        brandId,
        org.id,
        JSON.stringify({ logo: { sha: SHA, w: 480, h: 150, storageVersion: 'v1' } }),
      ],
    );
    const template = makeTemplate();
    const plain = await makePass(f, {
      orgId: org.id,
      template: template.resolved,
      ownerUserId: user.id,
    });
    const branded = await makePass(f, {
      orgId: org.id,
      template: template.resolved,
      ownerUserId: user.id,
    });
    await withoutTrigger(h.env.DB, 'passes_brand_immutable', () =>
      run(h.env.DB, 'UPDATE passes SET brand_id = ? WHERE id = ?', [brandId, branded.id]),
    );

    const ctx = createServiceContext(h.env, { clock: h.clock });
    const page = await listMyPasses(ctx, user.id, { limit: 10 });
    const by = (id: string) => {
      const item = page.items.find((i) => i.id === id);
      const brand = item?.brand;
      return {
        orgName: item?.orgName,
        brand: brand?.logo
          ? {
              ...brand,
              logo: {
                ...brand.logo,
                url: brand.logo.url.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}/g, '/<id>'),
              },
            }
          : brand,
      };
    };
    expect(by(plain.id)).toMatchInlineSnapshot(`
      {
        "brand": null,
        "orgName": "Acme",
      }
    `);
    expect(by(branded.id)).toMatchInlineSnapshot(`
      {
        "brand": {
          "logo": {
            "h": 150,
            "url": "/brand/<id>/<id>/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png",
            "w": 480,
          },
          "name": "Acme Kids",
        },
        "orgName": "Acme Kids",
      }
    `);
  });

  it('reads each brand once per page, not once per pass', async () => {
    const f = fixtures(h.env, h.clock);
    const user = await makeUser(f);
    const org = await makeOrg(f, { name: 'Acme' });
    const brandId = f.ids.id();
    await run(
      h.env.DB,
      `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
       VALUES (?, ?, 'Acme Kids', '{}', 'active', 1, 1, 1)`,
      [brandId, org.id],
    );
    const template = makeTemplate();
    for (let i = 0; i < 3; i++) {
      const pass = await makePass(f, {
        orgId: org.id,
        template: template.resolved,
        ownerUserId: user.id,
      });
      await withoutTrigger(h.env.DB, 'passes_brand_immutable', () =>
        run(h.env.DB, 'UPDATE passes SET brand_id = ? WHERE id = ?', [brandId, pass.id]),
      );
    }
    const reads: string[] = [];
    const prepare = h.env.DB.prepare.bind(h.env.DB);
    const spy = vi.spyOn(h.env.DB, 'prepare').mockImplementation((sql: string) => {
      if (/FROM brands\b/.test(sql)) reads.push(sql);
      return prepare(sql);
    });
    const page = await listMyPasses(createServiceContext(h.env, { clock: h.clock }), user.id, {
      limit: 10,
    });
    spy.mockRestore();
    expect(page.items.map((i) => i.brand?.name)).toEqual(Array(3).fill('Acme Kids'));
    expect(reads.length).toBe(1);
  });
});
