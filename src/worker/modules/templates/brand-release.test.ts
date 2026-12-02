import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { crc32 } from '../../../passkit/index.ts';
import type { PassJson, TemplateManifest } from '../../../passkit/types.ts';
import { first, run } from '../../platform/db.ts';
import { approveAppleRelease } from '../passes/apple-release-test-fixtures.ts';
import { ICON_PNG, type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { brandPreview, setBrand } from './brand.ts';
import { buildKey, sha1Hex } from './package/hash.ts';
import { brandDiffGroup } from './release-flow-diff.ts';
import { activeRelease, rollbackRelease } from './releases.ts';

let kit: Kit;
let seq = 0;

beforeAll(async () => {
  kit = await setupKit();
});

async function version(id: string, v: string) {
  const manifest = structuredClone(kit.template.manifest) as TemplateManifest;
  const pass = structuredClone(kit.template.passJson) as PassJson;
  const key = `templates/${kit.org.id}/${id}/${v}/icon.png`;
  await kit.env.BUCKET.put(key, ICON_PNG);
  const entry = {
    name: 'icon.png',
    slot: 'icon',
    scale: 1,
    size: ICON_PNG.length,
    sha1: await sha1Hex(ICON_PNG),
    crc32: crc32(ICON_PNG),
    width: 38,
    height: 38,
    source: { kind: 'r2', key },
  };
  const now = kit.clock.now();
  await run(
    kit.env.DB,
    `INSERT OR IGNORE INTO templates (id, org_id, slug, name, origin, active_version, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'uploaded', ?, ?, ?)`,
    [id, kit.org.id, id, manifest.name, v, now, now],
  );
  await run(
    kit.env.DB,
    `INSERT INTO template_versions (template_id, version, manifest, pass_json, assets, build_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      v,
      JSON.stringify(manifest),
      JSON.stringify(pass),
      JSON.stringify([entry]),
      await buildKey({ manifest, passJson: pass, assets: [entry] }),
      now,
    ],
  );
  return { key, size: ICON_PNG.length };
}

/** A fresh org-owned template with one version, and the options that release it. */
async function own() {
  const id = `brand-rel-${seq++}`;
  await version(id, '1.0.0');
  return { id, opts: { orgId: kit.org.id, templateId: id, version: '1.0.0' } };
}

async function brand(orgId: string, name: string, status = 'active'): Promise<string> {
  const id = kit.fx.ids.id();
  const now = kit.clock.now();
  await run(
    kit.env.DB,
    `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
     VALUES (?, ?, ?, '{}', ?, 1, ?, ?)`,
    [id, orgId, name, status, now, now],
  );
  return id;
}

/** Inserts a copy of a release row with some columns replaced. */
async function insertCopy(id: string, over: Record<string, unknown>) {
  const row = await first<Record<string, unknown>>(
    kit.env.DB,
    'SELECT * FROM template_releases WHERE id = ?',
    [id],
  );
  if (!row) throw new Error('missing release');
  const next: Record<string, unknown> = { ...row, id: kit.fx.ids.id(), ...over };
  const cols = Object.keys(next);
  return run(
    kit.env.DB,
    `INSERT INTO template_releases (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    cols.map((c) => next[c] as string | number | null),
  );
}

const live = (id: string) => activeRelease(kit.ctx, id, kit.org.id, 'live', 'apple');
const templateBrand = async (id: string) =>
  (
    await first<{ brand_id: string | null }>(
      kit.env.DB,
      'SELECT brand_id FROM templates WHERE id = ?',
      [id],
    )
  )?.brand_id;

describe('template brand in releases', () => {
  it('a draft brand change leaves the Live release unchanged until a Live release', async () => {
    const t = await own();
    const brandId = await brand(kit.org.id, 'Draft');
    const r1 = await approveAppleRelease(kit, { ...t.opts, mode: 'live' });
    const auth = r1.authorAuth;
    await setBrand(kit.ctx, auth, t.id, brandId);
    expect(await templateBrand(t.id)).toBe(brandId);
    const after = await live(t.id);
    expect(after?.id).toBe(r1.id);
    expect(after?.brandId ?? null).toBeNull();
    expect(await brandPreview(kit.ctx, auth, t.id, brandId)).toEqual({
      livePassesStay: 0,
      stayBrandId: null,
      livePasses: 0,
    });

    const r2 = await approveAppleRelease(kit, { ...t.opts, mode: 'live' });
    expect(r2.brandId).toBe(brandId);
    expect(r2.candidate.brandId).toBe(brandId);
    expect((await live(t.id))?.brandId).toBe(brandId);
    expect(r2.candidate.candidateHash).not.toBe(r1.candidate.candidateHash);

    const group = await brandDiffGroup(kit.env.DB, kit.org.id, null, brandId);
    expect(group?.group).toBe('brand');

    const rolled = await rollbackRelease(kit.ctx, r1.publisherAuth, t.id, {
      orgId: kit.org.id,
      mode: 'live',
      provider: 'apple',
      releaseId: r1.id,
      candidateHash: r1.candidateHash,
      expectedGeneration: r2.generation,
      reason: 'Back to the old brand.',
    });
    expect(rolled.brandId ?? null).toBeNull();
    expect((await live(t.id))?.brandId ?? null).toBeNull();
  });

  it('a release whose brand differs from its candidate aborts', async () => {
    const t = await own();
    const r = await approveAppleRelease(kit, { ...t.opts, mode: 'live' });
    const other = await brand(kit.org.id, 'Other');
    await expect(insertCopy(r.id, { brand_id: other })).rejects.toThrow(/RELEASE_BRAND_MISMATCH/);
  });

  it('a system release carries its previous release brand, not NULL', async () => {
    const t = await own();
    const brandId = await brand(kit.org.id, 'System');
    const first1 = await approveAppleRelease(kit, { ...t.opts, mode: 'live' });
    await setBrand(kit.ctx, first1.authorAuth, t.id, brandId);
    const r = await approveAppleRelease(kit, { ...t.opts, mode: 'live' });
    const copy = {
      candidate_id: null,
      approval_id: null,
      source: 'system',
      action: 'system',
      created_by: null,
      previous_release_id: r.id,
    };
    await expect(insertCopy(r.id, { ...copy, brand_id: null })).rejects.toThrow(
      /RELEASE_BRAND_MISMATCH/,
    );
    // The release-scope triggers need a baked head; the brand trigger is the one under test.
    await withoutTrigger(kit.env.DB, 'template_releases_insert', () =>
      insertCopy(r.id, { ...copy, brand_id: brandId, generation: r.generation + 1 }),
    );
  });

  it('a brand from another org is 404', async () => {
    const t = await own();
    const auth = (await approveAppleRelease(kit, { ...t.opts, mode: 'live' })).authorAuth;
    const foreign = await makeOrg(kit.fx);
    const foreignBrand = await brand(foreign.id, 'Foreign');
    await expect(setBrand(kit.ctx, auth, t.id, foreignBrand)).rejects.toMatchObject({
      code: 'BRAND_NOT_FOUND',
      status: 404,
    });
    await expect(brandPreview(kit.ctx, auth, t.id, foreignBrand)).rejects.toMatchObject({
      code: 'BRAND_NOT_FOUND',
    });
  });

  it('the preview names the brand live passes stay on, before and after the release', async () => {
    const t = await own();
    const brandId = await brand(kit.org.id, 'Stay');
    const r1 = await approveAppleRelease(kit, { ...t.opts, mode: 'live' });
    const auth = r1.authorAuth;
    const pass = await kit.pass({ mode: 'live' });
    await run(kit.env.DB, 'UPDATE passes SET template_id = ?, template_version = ? WHERE id = ?', [
      t.id,
      '1.0.0',
      pass.id,
    ]);
    await setBrand(kit.ctx, auth, t.id, brandId);
    expect(await brandPreview(kit.ctx, auth, t.id, brandId)).toEqual({
      livePassesStay: 1,
      stayBrandId: null,
      livePasses: 1,
    });
    await approveAppleRelease(kit, { ...t.opts, mode: 'live' });
    expect(await brandPreview(kit.ctx, auth, t.id, brandId)).toEqual({
      livePassesStay: 0,
      stayBrandId: brandId,
      livePasses: 1,
    });
  });
});
