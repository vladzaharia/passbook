import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makePass } from '../../../../test/helpers/index.ts';
import type { TemplateManifest } from '../../../passkit/types.ts';
import { all, first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { type BlueprintKit, blueprintKit } from './blueprint-test-fixtures.ts';
import { behaviors } from './build-check.ts';
import { validateManifest } from './package/manifest.ts';
import { extractArchive } from './package/unzip.ts';
import { generatedSource, syncBakedTemplates } from './sync.ts';

const STORE = 'baked:starter-store-card';
const MISSING_ORG = '01900000-0000-7000-8000-000000000000';

interface Item {
  id: string;
  name: string;
  blueprint: boolean;
  origin: string;
  orgId: string | null;
  activeVersion: string | null;
  icon: string | null;
  group: string | null;
  aliases: string[];
  family?: { id: string; label: string };
  variant?: string;
  fromBlueprint: { id: string; name: string } | null;
}
interface Detail extends Item {
  versions: { version: string; active: boolean }[];
  manifest: Record<string, unknown>;
}

let kit: BlueprintKit;
const items = async (query: string, headers = kit.admin) =>
  ((await (await kit.call(query, {}, headers)).json()) as { items: Item[] }).items;
const draftOf = async (id: string) => {
  const base = (await (await kit.call(`/${id}`)).json()) as Item;
  const v = (await (await kit.call(`/${id}/versions/${base.activeVersion}`)).json()) as {
    passJson: Record<string, unknown>;
    manifest: Record<string, unknown>;
    assets: { name: string; sha1: string }[];
  };
  return {
    passJson: v.passJson,
    manifest: v.manifest,
    assets: v.assets.map((a) => ({ name: a.name, sha1: a.sha1 })),
  };
};

beforeAll(async () => {
  kit = await blueprintKit();
});

describe('the blueprint flag', () => {
  it('comes from the manifest, on the starters only, and the sync writes it', async () => {
    const blueprints = generatedSource.templates.filter((t) => t.blueprint).map((t) => t.id);
    expect(blueprints.length).toBeGreaterThanOrEqual(6);
    expect(blueprints.every((id) => id.startsWith('baked:starter-'))).toBe(true);
    const listed = await items('?blueprint=true&limit=200');
    expect(listed.map((i) => i.id).sort()).toEqual([...blueprints].sort());
    expect(listed.every((i) => i.blueprint && i.orgId === null && i.icon !== null)).toBe(true);
    const rows = await all<{ id: string }>(
      kit.env.DB,
      'SELECT id FROM templates WHERE blueprint = 1 ORDER BY id',
    );
    expect(rows.map((r) => r.id)).toEqual([...blueprints].sort());
  });

  it('keeps Henry’s templates real, and lists templates without blueprints by default', async () => {
    expect((await items('?limit=200')).some((i) => i.blueprint)).toBe(false);
    const henrys = await items(`?orgId=${kit.henrys.id}&limit=200`);
    expect(henrys.some((i) => i.blueprint)).toBe(false);
    expect(henrys.map((i) => i.id)).toEqual(
      expect.arrayContaining(['baked:henrys-blue', 'baked:henrys-copper']),
    );
    expect(await (await kit.call('/baked:henrys-copper')).json()).toMatchObject({
      blueprint: false,
      fromBlueprint: null,
    });
    expect(await (await kit.call(`/${STORE}`)).json()).toMatchObject({
      blueprint: true,
      name: 'Balance card',
      icon: 'coins',
    });
  });

  it('is refused in an uploaded manifest, and display.icon must be curated', () => {
    const manifest = {
      schema: 1,
      name: 'X',
      inputs: { type: 'object' },
      sample: {},
      bindings: [],
      display: { title: 'x', icon: 'coins' },
    } as unknown as TemplateManifest;
    const pass = { generic: { primaryFields: [] } } as never;
    const errors = (m: unknown, uploaded: boolean) =>
      validateManifest(m as TemplateManifest, pass, { uploaded })
        .filter((i) => i.severity === 'error')
        .map((i) => i.code);
    expect(errors(manifest, true)).toEqual([]);
    expect(errors({ ...manifest, blueprint: true }, true)).toContain('MANIFEST_BLUEPRINT');
    expect(errors({ ...manifest, blueprint: true }, false)).toEqual([]);
    expect(errors({ ...manifest, display: { title: 'x', icon: 'rocket' } }, true)).toContain(
      'MANIFEST_ICON',
    );
  });
});

describe('gallery metadata', () => {
  it('archives a blueprint that left the build and lists it nowhere', async () => {
    const id = 'baked:starter-poster-generic';
    expect(generatedSource.templates.some((t) => t.id === id)).toBe(false);
    await run(
      kit.env.DB,
      `INSERT INTO templates (id, org_id, slug, name, origin, active_version, status, styles, blueprint, created_at, updated_at)
       VALUES (?, NULL, 'starter-poster-generic', 'Poster card', 'baked', NULL, 'active', '[]', 1, 1, 1)`,
      [id],
    );
    // The sync skips an unchanged build; clearing its hash makes this run read the build again.
    await run(
      kit.env.DB,
      "DELETE FROM settings WHERE scope = 'system' AND key = 'templates.baked_hash'",
    );
    await syncBakedTemplates(createServiceContext(kit.env, { clock: kit.clock }));
    expect(
      (
        await first<{ status: string }>(kit.env.DB, 'SELECT status FROM templates WHERE id = ?', [
          id,
        ])
      )?.status,
    ).toBe('archived');
    const listed = await items('?blueprint=true&limit=200');
    expect(listed.some((i) => i.id === id)).toBe(false);
    expect(listed.map((i) => i.id).sort()).toEqual(
      generatedSource.templates
        .filter((t) => t.blueprint)
        .map((t) => t.id)
        .sort(),
    );
  });

  it('puts every starter in one of the gallery groups, with search aliases', async () => {
    const listed = await items('?blueprint=true&limit=200');
    const groups = ['get-in', 'save-spend', 'membership-id', 'prove-collect'];
    expect(listed.every((i) => i.group !== null && groups.includes(i.group))).toBe(true);
    expect(listed.every((i) => i.aliases.length > 0)).toBe(true);
    expect(listed.find((i) => i.id === STORE)).toMatchObject({
      group: 'save-spend',
      aliases: expect.arrayContaining(['gift']),
    });
  });

  it('refuses an unknown group and malformed aliases', () => {
    const base = {
      schema: 1,
      name: 'X',
      inputs: { type: 'object' },
      sample: {},
      bindings: [],
    };
    const pass = { generic: { primaryFields: [] } } as never;
    const codes = (display: Record<string, unknown>) =>
      validateManifest(
        { ...base, display: { title: 'x', ...display } } as unknown as TemplateManifest,
        pass,
        { uploaded: true },
      )
        .filter((i) => i.severity === 'error')
        .map((i) => i.code);
    expect(codes({ group: 'get-in', aliases: ['gift'] })).toEqual([]);
    expect(codes({ group: 'fun' })).toContain('MANIFEST_GROUP');
    expect(codes({ aliases: 'gift' })).toContain('MANIFEST_ALIASES');
    expect(codes({ aliases: [''] })).toContain('MANIFEST_ALIASES');
  });

  it('checks display.family and display.variant', () => {
    const base = {
      schema: 1,
      name: 'X',
      inputs: { type: 'object' },
      sample: {},
      bindings: [],
    };
    const pass = { generic: { primaryFields: [] } } as never;
    const codes = (display: Record<string, unknown>, uploaded = false) =>
      validateManifest(
        { ...base, display: { title: 'x', ...display } } as unknown as TemplateManifest,
        pass,
        { uploaded },
      )
        .filter((i) => i.severity === 'error')
        .map((i) => i.code);
    const family = { id: 'access', label: 'Access' };
    expect(codes({ family, variant: 'Member' })).toEqual([]);
    expect(codes({ family })).toEqual([]);
    expect(codes({ family: { id: 'Access', label: 'Access' } })).toContain('MANIFEST_FAMILY');
    expect(codes({ family: { id: 'access', label: '' } })).toContain('MANIFEST_FAMILY');
    expect(codes({ family: { id: 'access', label: 'x'.repeat(25) } })).toContain('MANIFEST_FAMILY');
    expect(codes({ family: 'access' })).toContain('MANIFEST_FAMILY');
    expect(codes({ variant: 'Member' })).toContain('MANIFEST_VARIANT');
    expect(codes({ family, variant: '' })).toContain('MANIFEST_VARIANT');
    // An uploaded template cannot set them at all: they belong to built-in blueprints.
    expect(codes({ family, variant: 'Member' }, true)).toEqual(['MANIFEST_FAMILY']);
    expect(codes({ variant: 'Member' }, true)).toEqual(['MANIFEST_FAMILY']);
    expect(codes({}, true)).toEqual([]);
  });

  it('lists the family and variant of the access, events and travel blueprints', async () => {
    const listed = await items('?blueprint=true&limit=200');
    const of = (slug: string) => listed.find((i) => i.id === `baked:starter-${slug}`);
    expect(of('staff-badge')).toMatchObject({
      family: { id: 'access', label: 'Access' },
      variant: 'Staff',
    });
    expect(of('timed-ticket')).toMatchObject({ family: { id: 'events' }, variant: 'Timed' });
    expect(of('transit-ticket')).toMatchObject({ family: { id: 'travel' }, variant: 'Transit' });
    expect(of('store-card')?.family).toBeUndefined();
    expect(await (await kit.call('/baked:starter-day-pass')).json()).toMatchObject({
      family: { id: 'access' },
      variant: 'Day',
    });
  });
});

describe('use a blueprint', () => {
  it('makes the first version of a template in the org, as a candidate', async () => {
    const res = await kit.post(`/${STORE}/use`, { orgId: kit.org.id, name: 'Gym Card' });
    expect(res.status).toBe(201);
    const body = (await res.json()) as Detail;
    expect(body).toMatchObject({
      blueprint: false,
      origin: 'uploaded',
      orgId: kit.org.id,
      name: 'Gym Card',
      activeVersion: null,
      fromBlueprint: { id: STORE },
    });
    expect(body.versions).toHaveLength(1);
    expect(body.versions[0]?.active).toBe(false);
    expect('blueprint' in body.manifest).toBe(false);
    expect(body.manifest.name).toBe('Gym Card');
    const audit = await first<{ detail: string }>(
      kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'template.use_blueprint' AND target_id = ?",
      [body.id],
    );
    expect(JSON.parse(audit?.detail ?? '{}')).toMatchObject({ sourceId: STORE });
  });

  it('drops the family and variant of a blueprint from the template made of it', async () => {
    const res = await kit.post('/baked:starter-staff-badge/use', {
      orgId: kit.org.id,
      name: 'Badge Copy',
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as Detail;
    expect(body.family).toBeUndefined();
    expect(body.variant).toBeUndefined();
    const display = body.manifest.display as Record<string, unknown>;
    expect(display).not.toHaveProperty('family');
    expect(display).not.toHaveProperty('variant');
    expect(display).toMatchObject({ group: 'get-in' });
  });

  it('lists the new template for its org only, never as a blueprint', async () => {
    const mine = await items(`?orgId=${kit.org.id}`);
    expect(mine.find((i) => i.name === 'Gym Card')).toMatchObject({
      blueprint: false,
      fromBlueprint: { id: STORE },
    });
    expect((await items('?blueprint=true&limit=200')).some((i) => i.orgId !== null)).toBe(false);
    expect((await items(`?orgId=${kit.other.id}`)).some((i) => i.fromBlueprint)).toBe(false);
  });

  it('refuses a taken name, an unknown org, a template and an unknown id', async () => {
    const taken = await kit.post(`/${STORE}/use`, { orgId: kit.org.id, name: 'Gym Card' });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({ code: 'TEMPLATE_EXISTS' });
    expect((await kit.post(`/${STORE}/use`, { orgId: MISSING_ORG, name: 'A B' })).status).toBe(404);
    const gym = (await items(`?orgId=${kit.org.id}`)).find((i) => i.name === 'Gym Card');
    const template = await kit.post(`/${gym?.id}/use`, { orgId: kit.org.id, name: 'Copy' });
    expect(template.status).toBe(422);
    expect(await template.json()).toMatchObject({ code: 'TEMPLATE_NOT_BLUEPRINT' });
    const henrys = await kit.post('/baked:henrys-blue/use', { orgId: kit.henrys.id, name: 'Copy' });
    expect(await henrys.json()).toMatchObject({ code: 'TEMPLATE_NOT_BLUEPRINT' });
    expect((await kit.post('/baked:nope/use', { orgId: kit.org.id, name: 'Copy' })).status).toBe(
      404,
    );
  });

  it('uses the blueprint a retired id folded into, and still refuses an unknown one', async () => {
    const res = await kit.post('/baked:starter-poster-generic/use', {
      orgId: kit.org.id,
      name: 'Folded Card',
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as Detail).fromBlueprint).toMatchObject({
      id: 'baked:starter-generic',
      name: 'Membership',
    });
    const check = await kit.post('/baked:starter-poster-generic/use/check', {
      orgId: kit.org.id,
      name: 'Folded Check',
      version: await draftOf('baked:starter-generic'),
    });
    expect(check.status).toBe(200);
    expect(
      (await kit.post('/baked:starter-poster-nope/use', { orgId: kit.org.id, name: 'X Card' }))
        .status,
    ).toBe(404);
  });

  it('refuses a blueprint that is no longer offered, with its own code', async () => {
    // A blueprint that left the build is archived by the sync; one still in the build is reactivated.
    const id = 'baked:retired-blueprint';
    await run(
      kit.env.DB,
      `INSERT INTO templates (id, org_id, slug, name, origin, active_version, status, styles, blueprint, created_at, updated_at)
       VALUES (?, NULL, 'retired-blueprint', 'Retired', 'baked', NULL, 'archived', '[]', 1, 1, 1)`,
      [id],
    );
    const use = () => kit.post(`/${id}/use`, { orgId: kit.org.id, name: 'Retired Card' });
    const refused = await use();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'TEMPLATE_BLUEPRINT_INACTIVE' });
    // Positive control: active, the same request no longer gets that code.
    await run(kit.env.DB, "UPDATE templates SET status = 'active' WHERE id = ?", [id]);
    expect(await (await use()).json()).not.toMatchObject({ code: 'TEMPLATE_BLUEPRINT_INACTIVE' });
  });

  it('needs a template author in the destination org', async () => {
    const reader = await kit.member(kit.org.id, ['read_only']);
    const author = await kit.member(kit.org.id, ['template_author']);
    const body = { orgId: kit.org.id, name: 'Author Card' };
    await expectProblem(await kit.post(`/${STORE}/use`, body, reader.headers), 403, 'FORBIDDEN');
    expect(
      (await kit.post(`/${STORE}/use`, { ...body, orgId: kit.other.id }, author.headers)).status,
    ).toBe(404);
    expect((await kit.post(`/${STORE}/use`, body, author.headers)).status).toBe(201);
  });

  it('saves the designer draft as the first version, without the flag', async () => {
    const draft = await draftOf(STORE);
    // The designer sends the blueprint's own manifest, flag included.
    expect(draft.manifest.blueprint).toBe(true);
    const res = await kit.post(`/${STORE}/use`, {
      orgId: kit.org.id,
      name: 'Draft Card',
      version: { ...draft, passJson: { ...draft.passJson, description: 'Gym balance card' } },
    });
    expect(res.status, await res.clone().text()).toBe(201);
    const body = (await res.json()) as Detail;
    expect(body.versions).toHaveLength(1);
    expect(body.manifest).toMatchObject({ name: 'Draft Card' });
    expect('blueprint' in body.manifest).toBe(false);
    expect(body).toMatchObject({ blueprint: false, fromBlueprint: { id: STORE } });
    const row = await first<{ source_blueprint: string; blueprint: number }>(
      kit.env.DB,
      'SELECT source_blueprint, blueprint FROM templates WHERE id = ?',
      [body.id],
    );
    expect(row).toEqual({ source_blueprint: STORE, blueprint: 0 });
  });

  it('checks a draft for the org without saving anything', async () => {
    const draft = await draftOf(STORE);
    const res = await kit.post(`/${STORE}/use/check`, {
      orgId: kit.org.id,
      name: 'Checked Card',
      version: draft,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      saved: false,
      report: { ok: true },
      passJson: expect.objectContaining({ description: expect.any(String) }),
    });
    const broken = await kit.post(`/${STORE}/use/check`, {
      orgId: kit.org.id,
      name: 'Checked Card',
      version: { ...draft, manifest: { ...draft.manifest, display: {} } },
    });
    expect(await broken.json()).toMatchObject({ saved: false, report: { ok: false } });
    expect((await items(`?orgId=${kit.org.id}&q=Checked`)).length).toBe(0);
    // A blueprint itself stays read-only, draft or not.
    const save = await kit.post(`/${STORE}/versions`, { ...draft, dryRun: true });
    expect(await save.json()).toMatchObject({ code: 'TEMPLATE_BAKED' });
  });
});

describe('blueprints stay platform-wide', () => {
  it('refuses an org assignment', async () => {
    const patch = (orgId: string | null) =>
      kit.call(`/${STORE}`, {
        method: 'PATCH',
        body: JSON.stringify({ orgId }),
        headers: { 'content-type': 'application/json' },
      });
    const refused = await patch(kit.org.id);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'TEMPLATE_IS_BLUEPRINT' });
    expect((await patch(null)).status).toBe(200);
    expect(
      (
        await first<{ org_id: string | null }>(
          kit.env.DB,
          'SELECT org_id FROM templates WHERE id = ?',
          [STORE],
        )
      )?.org_id,
    ).toBeNull();
  });

  it('exports a package without the flag', async () => {
    const res = await kit.call(`/${STORE}/package`);
    expect(res.status).toBe(200);
    const files = extractArchive(new Uint8Array(await res.arrayBuffer())).files;
    const manifest = JSON.parse(
      new TextDecoder().decode(files.get('wallet.template.json')),
    ) as Record<string, unknown>;
    expect(manifest.name).toEqual(expect.any(String));
    expect('blueprint' in manifest).toBe(false);
  });

  it('exports a family blueprint without family or variant, so the package uploads', async () => {
    const res = await kit.call('/baked:starter-staff-badge/package');
    expect(res.status).toBe(200);
    const files = extractArchive(new Uint8Array(await res.arrayBuffer())).files;
    const manifest = JSON.parse(
      new TextDecoder().decode(files.get('wallet.template.json')),
    ) as Record<string, unknown>;
    const display = manifest.display as Record<string, unknown>;
    expect(display).not.toHaveProperty('family');
    expect(display).not.toHaveProperty('variant');
    const passJson = JSON.parse(new TextDecoder().decode(files.get('pass.json')));
    const errors = validateManifest(manifest as unknown as TemplateManifest, passJson, {
      uploaded: true,
      behaviors,
    }).filter((i) => i.severity === 'error');
    expect(errors).toEqual([]);
  });
});

describe('pickers', () => {
  it('offer only templates that issue: no blueprint, Henry’s included', async () => {
    const eligible = async (orgId: string) => {
      const res = await kit.call(`/eligible?orgId=${orgId}&mode=live&provider=apple&limit=200`);
      expect(res.status).toBe(200);
      return ((await res.json()) as { items: { templateId: string }[] }).items.map(
        (i) => i.templateId,
      );
    };
    const henrys = await eligible(kit.henrys.id);
    expect(henrys).toEqual(expect.arrayContaining(['baked:henrys-blue', 'baked:henrys-copper']));
    expect(henrys.some((id) => id.startsWith('baked:starter-'))).toBe(false);
    expect((await eligible(kit.org.id)).some((id) => id.startsWith('baked:starter-'))).toBe(false);
  });

  it('offers a scan picker the blueprints the org has live passes on, and no one else', async () => {
    const eligible = async (orgId: string, purpose?: string) => {
      const q = purpose ? `&purpose=${purpose}` : '';
      const res = await kit.call(`/eligible?orgId=${orgId}&mode=live&provider=apple&limit=200${q}`);
      expect(res.status).toBe(200);
      return ((await res.json()) as { items: { templateId: string }[] }).items.map(
        (i) => i.templateId,
      );
    };
    const active = (await (await kit.call(`/${STORE}`)).json()) as { activeVersion: string };
    await makePass(kit.f, {
      orgId: kit.org.id,
      template: { id: STORE, version: active.activeVersion } as never,
      persist: false,
    });
    // Positive control: the org with a pass sees the blueprint when scanning, never when issuing.
    expect(await eligible(kit.org.id, 'scan')).toContain(STORE);
    expect(await eligible(kit.org.id, 'issue')).not.toContain(STORE);
    expect(await eligible(kit.org.id)).not.toContain(STORE);
    // Another org has no pass on it, and the other blueprints stay out.
    expect(await eligible(kit.other.id, 'scan')).not.toContain(STORE);
    expect(
      (await eligible(kit.org.id, 'scan')).filter((id) => id.startsWith('baked:starter-')),
    ).toEqual([STORE]);
  });
});

describe('quick setup', () => {
  it('makes a tracked template with the chosen colours', async () => {
    const draft = await draftOf(STORE);
    const res = await kit.post(`/${STORE}/use`, {
      orgId: kit.org.id,
      name: 'Branded Card',
      version: { ...draft, passJson: { ...draft.passJson, backgroundColor: 'rgb(29,58,186)' } },
    });
    expect(res.status, await res.clone().text()).toBe(201);
    const body = (await res.json()) as Detail;
    expect(body).toMatchObject({ blueprint: false, fromBlueprint: { id: STORE } });
    const saved = (await (
      await kit.call(`/${body.id}/versions/${body.versions[0]?.version}`)
    ).json()) as { passJson: Record<string, unknown> };
    expect(saved.passJson.backgroundColor).toBe('rgb(29,58,186)');
  });
});
