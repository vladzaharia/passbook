import { beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  makeOrg,
  makeSession,
  makeUser,
  orgManager,
  persistTemplate,
} from '../../../../test/helpers/index.ts';
import {
  BulkPassActionResponseSchema,
  PassDetailSchema,
  PassListSchema,
} from '../../../shared/contracts/index.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { enqueuePush } from '../delivery/service.ts';
import { putBrandingImage } from '../orgs/branding.ts';
import { makePng } from '../templates/package/fixtures.ts';
import { approveAppleRelease } from './apple-release-test-fixtures.ts';
import { setPlaceholderHashes } from './branding.ts';
import { ICON_PNG, type Kit, setupKit } from './pass-test-fixtures.ts';
import { getPass } from './repo-read-pass.ts';
import { setupTenantTestAuth, type TenantTestAuth } from './tenant-test-fixtures.ts';

const ORIGIN = 'https://wallet.test';
let kit: Kit;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  kit = await setupKit();
  auth = await setupTenantTestAuth(kit);
  app = createApp({ stores: auth.stores, clock: kit.clock });
});

const api = (path: string, init: RequestInit = {}) =>
  app.request(`${ORIGIN}/api/v1${path}`, init, kit.env);
const post = (path: string, body: unknown, headers = auth.admin()) =>
  api(path, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const detail = async (id: string) =>
  PassDetailSchema.parse(await (await api(`/passes/${id}`, { headers: auth.admin() })).json());

describe('detail after a refresh', () => {
  it('parses with the contract once the outbox holds a push row', async () => {
    const pass = await kit.pass();
    expect((await post(`/passes/${pass.id}/refresh`, {})).status).toBe(202);
    await enqueuePush(jobCtxOf(kit), pass.id, 'refresh');
    await kit.settle();
    const res = await api(`/passes/${pass.id}`, { headers: auth.admin() });
    const parsed = PassDetailSchema.safeParse(await res.json());
    expect(parsed.success).toBe(true);
    expect(parsed.data?.deliveries[0]?.id).toMatch(/^push:.+:refresh:/);
    expect(parsed.data?.deliveries[0]?.id.length).toBeGreaterThan(64);
  });
});

describe('devices', () => {
  it('counts devices in the list, filters by them and lists them on the detail', async () => {
    const on = await kit.pass({ memberName: 'On Device' });
    const off = await kit.pass({ memberName: 'Off Device' });
    await kit.device(on, 'device-library-abc123', 'token-1');
    const list = async (q: string) =>
      PassListSchema.parse(
        await (
          await api(`/passes?orgId=${encodeURIComponent(kit.org.id)}&limit=200&${q}`, {
            headers: auth.admin(),
          })
        ).json(),
      ).items;
    const all1 = await list('');
    expect(all1.find((p) => p.id === on.id)?.deviceCount).toBe(1);
    expect(all1.find((p) => p.id === off.id)?.deviceCount).toBe(0);
    const yes = (await list('onDevice=true')).map((p) => p.id);
    const no = (await list('onDevice=false')).map((p) => p.id);
    expect(yes).toContain(on.id);
    expect(yes).not.toContain(off.id);
    expect(no).toContain(off.id);
    expect(no).not.toContain(on.id);
    const d = await detail(on.id);
    expect(d.registrations).toBe(1);
    expect(d.devices).toEqual([
      {
        shortId: 'abc123',
        device: expect.stringMatching(/^[0-9a-f]{12}$/),
        createdAt: expect.any(Number),
        lastPush: null,
      },
    ]);
    expect(JSON.stringify(d)).not.toContain('device-library');
  });
});

describe('bulk actions', () => {
  it('voids exactly the selected passes, each audited', async () => {
    const picked = await Promise.all([1, 2, 3].map((n) => kit.pass({ memberName: `Bulk ${n}` })));
    const other = await kit.pass({ memberName: 'Untouched' });
    const res = await post('/passes/bulk', {
      action: 'void',
      ids: picked.map((p) => p.id),
      orgId: kit.org.id,
    });
    expect(res.status).toBe(200);
    expect(BulkPassActionResponseSchema.parse(await res.json())).toEqual({ done: 3, skipped: [] });
    for (const p of picked) expect((await getPass(kit.env.DB, p.id))?.status).toBe('voided');
    expect((await getPass(kit.env.DB, other.id))?.status).toBe('active');
    const audits = await all<{ target_id: string }>(
      kit.env.DB,
      "SELECT target_id FROM audit_log WHERE action = 'pass.void' AND target_id IN (?, ?, ?)",
      picked.map((p) => p.id),
    );
    expect(audits).toHaveLength(3);
    const voided = await detail(picked[0]?.id ?? '');
    expect(voided.voided).toMatchObject({ at: expect.any(Number), actorType: 'user' });
  });

  it('rejects ids from another org and changes nothing', async () => {
    const orgB = await makeOrg(kit.fx, { name: 'Other Org' });
    await approveAppleRelease(kit, { orgId: orgB.id, mode: 'live' });
    const mine = await kit.pass({ memberName: 'Mine' });
    const theirs = await kit.pass({ memberName: 'Theirs', orgId: orgB.id });
    const ids = [mine.id, theirs.id];
    const scopedKey = await auth.apiKey({ orgId: kit.org.id, scopes: ['passes:write'] });
    await expectProblem(
      await post('/passes/bulk', { action: 'void', ids }, scopedKey),
      404,
      'PASS_NOT_FOUND',
    );
    expect((await post('/passes/bulk', { action: 'void', ids, orgId: kit.org.id })).status).toBe(
      404,
    );
    expect((await getPass(kit.env.DB, mine.id))?.status).toBe('active');
    expect((await getPass(kit.env.DB, theirs.id))?.status).toBe('active');
  });

  it('answers a foreign first id exactly like an unknown one when no org is named', async () => {
    const orgB = await makeOrg(kit.fx, { name: 'Hidden Org' });
    await approveAppleRelease(kit, { orgId: orgB.id, mode: 'live' });
    const theirs = await kit.pass({ memberName: 'Hidden', orgId: orgB.id });
    const stranger = await makeSession(kit.fx, { userId: (await makeUser(kit.fx)).id });
    const headers = { ...stranger.headers, origin: ORIGIN };
    const foreign = await post('/passes/bulk', { action: 'void', ids: [theirs.id] }, headers);
    const unknown = await post('/passes/bulk', { action: 'void', ids: ['no-such-pass'] }, headers);
    await expectProblem(foreign, 404, 'PASS_NOT_FOUND');
    await expectProblem(unknown, 404, 'PASS_NOT_FOUND');
    expect((await getPass(kit.env.DB, theirs.id))?.status).toBe('active');
  });

  it('emails holders and skips passes without one; caps the selection at 100', async () => {
    const withHolder = await kit.pass({ holderEmail: 'bulk@example.com' });
    const without = await kit.pass();
    const res = await post('/passes/bulk', {
      action: 'send_email',
      ids: [withHolder.id, without.id],
    });
    expect(BulkPassActionResponseSchema.parse(await res.json())).toEqual({
      done: 1,
      skipped: [{ id: without.id, code: 'NO_RECIPIENT' }],
    });
    const many = Array.from({ length: 101 }, (_, i) => `id-${i}`);
    expect((await post('/passes/bulk', { action: 'void', ids: many })).status).toBe(422);
  });
});

describe('change messages', () => {
  it('adds them only with Notify holders, only for changed fields', async () => {
    const resolved = kit.registry.add({
      id: 'tpl-notify',
      orgId: null,
      version: 'v1',
      manifest: {
        ...kit.template.manifest,
        inputs: {
          type: 'object',
          required: ['memberName'],
          properties: { memberName: { type: 'string' }, message: { type: 'string' } },
        },
        bindings: [
          { to: { field: 'name' }, value: '{{memberName}}' },
          { to: { field: 'note' }, value: '{{message}}' },
        ],
      },
      passJson: {
        ...kit.template.passJson,
        generic: {
          primaryFields: [{ key: 'name', label: 'Member', value: '', changeMessage: 'Now %@' }],
          backFields: [{ key: 'note', label: 'Message', value: '', changeMessage: '%@' }],
        },
      },
      assets: { 'icon.png': ICON_PNG },
    });
    await persistTemplate(kit.fx, resolved, { registry: kit.registry });
    const release = await approveAppleRelease(kit, {
      orgId: kit.org.id,
      mode: 'live',
      templateId: resolved.id,
      version: resolved.version,
    });
    const created = await post('/passes', {
      orgId: kit.org.id,
      templateId: resolved.id,
      templateVersion: release.version,
      releaseId: release.id,
      releaseGeneration: release.generation,
      mode: 'live',
      input: { memberName: 'Ana', message: 'Hello' },
    });
    const id = ((await created.json()) as { id: string }).id;
    const patch = async (input: Record<string, unknown>, notify?: boolean) => {
      const current = await detail(id);
      const res = await api(`/passes/${id}`, {
        method: 'PATCH',
        headers: {
          ...auth.admin(),
          'content-type': 'application/json',
          'if-match': `"${current.version}"`,
        },
        body: JSON.stringify({ input, ...(notify === undefined ? {} : { notify }) }),
      });
      expect(res.status).toBe(200);
      return PassDetailSchema.parse(await res.json()).passJson as {
        generic: {
          primaryFields: { changeMessage?: string }[];
          backFields: { changeMessage?: string }[];
        };
      };
    };
    const quiet = await patch({ message: 'Doors at 7' });
    expect(JSON.stringify(quiet)).not.toContain('changeMessage');
    const loud = await patch({ memberName: 'Ana B' }, true);
    expect(loud.generic.primaryFields[0]?.changeMessage).toBe('Now %@');
    expect(loud.generic.backFields[0]?.changeMessage).toBeUndefined();
  });
});

describe('placeholder art', () => {
  it('warns on a template made from a blueprint by the file hash, not the id', async () => {
    const resolved = kit.registry.add({
      id: `tpl-from-blueprint-${kit.fx.ids.token(4)}`,
      orgId: kit.org.id,
      version: 'v1',
      manifest: kit.template.manifest,
      passJson: kit.template.passJson,
      assets: { 'icon.png': ICON_PNG },
    });
    await persistTemplate(kit.fx, resolved, { registry: kit.registry });
    const release = await approveAppleRelease(kit, {
      orgId: kit.org.id,
      mode: 'live',
      templateId: resolved.id,
      version: resolved.version,
    });
    const create = async () =>
      PassDetailSchema.parse(
        await (
          await post('/passes', {
            orgId: kit.org.id,
            templateId: resolved.id,
            templateVersion: release.version,
            releaseId: release.id,
            releaseGeneration: release.generation,
            mode: 'live',
            input: { memberName: 'Placeholder' },
          })
        ).json(),
      );
    expect((await create()).warnings.map((w) => w.code)).not.toContain('PLATFORM_BRANDING');
    const icon = resolved.assets.find((a) => a.slot === 'icon');
    if (!icon) throw new Error('The icon is missing');
    setPlaceholderHashes(new Set([icon.sha1]));
    onTestFinished(() => setPlaceholderHashes(null));
    expect((await create()).warnings.find((w) => w.code === 'PLATFORM_BRANDING')).toMatchObject({
      message: "Uses the placeholder icon. Add the organization's icon in Brand and channels.",
      path: 'icon',
      fix: { action: 'upload_icon' },
    });
  });
});

describe('placeholder art of an older blueprint build', () => {
  it('warns when the art matches any stored version of the source blueprint', async () => {
    const resolved = kit.registry.add({
      id: `tpl-old-art-${kit.fx.ids.token(4)}`,
      orgId: kit.org.id,
      version: 'v1',
      manifest: kit.template.manifest,
      passJson: kit.template.passJson,
      assets: { 'icon.png': ICON_PNG },
    });
    await persistTemplate(kit.fx, resolved, { registry: kit.registry });
    const release = await approveAppleRelease(kit, {
      orgId: kit.org.id,
      mode: 'live',
      templateId: resolved.id,
      version: resolved.version,
    });
    const icon = resolved.assets.find((a) => a.slot === 'icon');
    if (!icon) throw new Error('The icon is missing');
    // The current build knows none of the old art: only the blueprint's stored versions do.
    setPlaceholderHashes(new Set());
    onTestFinished(() => setPlaceholderHashes(null));
    const db = kit.env.DB;
    const blueprintId = `bp-old-${kit.fx.ids.token(4)}`;
    await run(
      db,
      `INSERT INTO templates (id, org_id, slug, name, origin, active_version, status, styles, blueprint, created_at, updated_at)
       VALUES (?, NULL, ?, 'Old blueprint', 'baked', 'v2', 'active', '[]', 1, 1, 1)`,
      [blueprintId, blueprintId],
    );
    for (const [version, sha1] of [
      ['v1', icon.sha1],
      ['v2', 'f'.repeat(40)],
    ] as const)
      await run(
        db,
        `INSERT INTO template_versions (template_id, version, manifest, pass_json, assets, report, created_at)
         VALUES (?, ?, '{}', '{}', ?, '{}', 1)`,
        [blueprintId, version, JSON.stringify([{ name: 'icon.png', slot: 'icon', sha1 }])],
      );
    const create = async () =>
      PassDetailSchema.parse(
        await (
          await post('/passes', {
            orgId: kit.org.id,
            templateId: resolved.id,
            templateVersion: release.version,
            releaseId: release.id,
            releaseGeneration: release.generation,
            mode: 'live',
            input: { memberName: 'Old art' },
          })
        ).json(),
      );
    expect((await create()).warnings.map((w) => w.code)).not.toContain('PLATFORM_BRANDING');
    await run(db, 'UPDATE templates SET source_blueprint = ? WHERE id = ?', [
      blueprintId,
      resolved.id,
    ]);
    expect((await create()).warnings.find((w) => w.code === 'PLATFORM_BRANDING')).toMatchObject({
      path: 'icon',
    });
  });
});

describe('tenant identity', () => {
  it('names the org, warns on blueprint art and downloads under the org and title', async () => {
    const resolved = kit.registry.add({
      id: 'baked:starter-tenant',
      orgId: null,
      version: 'v1',
      manifest: kit.template.manifest,
      passJson: { ...kit.template.passJson, logoText: 'Wallet', description: 'Wallet store card' },
      assets: { 'icon.png': ICON_PNG },
    });
    await persistTemplate(kit.fx, resolved, { registry: kit.registry });
    const release = await approveAppleRelease(kit, {
      orgId: kit.org.id,
      mode: 'live',
      templateId: resolved.id,
      version: resolved.version,
    });
    const create = async () =>
      PassDetailSchema.parse(
        await (
          await post('/passes', {
            orgId: kit.org.id,
            templateId: resolved.id,
            templateVersion: release.version,
            releaseId: release.id,
            releaseGeneration: release.generation,
            mode: 'live',
            input: { memberName: 'Maya Chen' },
          })
        ).json(),
      );
    const plain = await create();
    expect(plain.passJson).toMatchObject({
      logoText: kit.org.name,
      description: `${kit.org.name} store card`,
    });
    expect(plain.warnings.map((w) => w.code)).toContain('PLATFORM_BRANDING');
    expect(plain.warnings.filter((w) => w.code === 'PLATFORM_BRANDING')).toMatchObject([
      { path: 'logo', fix: { action: 'upload_logo' } },
      { path: 'icon', fix: { action: 'upload_icon' } },
    ]);

    await run(kit.env.DB, 'UPDATE orgs SET branding = ? WHERE id = ?', [
      JSON.stringify({
        logoHasName: true,
        passColors: { background: 'rgb(10, 20, 30)', foreground: 'rgb(250, 250, 250)' },
      }),
      kit.org.id,
    ]);
    const admin = { type: 'user', id: 'admin' } as const;
    const b64 = (png: Uint8Array) => btoa(String.fromCharCode(...png));
    const manager = await orgManager(kit.fx, kit.ctx, kit.org.id);
    const icon = { x3: b64(makePng(114, 114)) };
    await putBrandingImage(kit.ctx, admin, kit.org.id, 'icon', icon, undefined, manager);
    const logo = { x3: b64(makePng(480, 150)) };
    await putBrandingImage(kit.ctx, admin, kit.org.id, 'logo', logo, undefined, manager);
    const branded = await create();
    expect(branded.passJson.logoText).toBeUndefined();
    expect(branded.passJson.backgroundColor).toBe('rgb(10, 20, 30)');
    expect(branded.warnings.map((w) => w.code)).not.toContain('PLATFORM_BRANDING');

    const res = await app.request(new URL(branded.downloadUrl ?? '').pathname, {}, kit.env);
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename="${kit.org.slug}-maya-chen.pkpass"`,
    );
  });
});

describe('download link and the Apple channel', () => {
  it('reports the channel the link is gated on, and the link answers CHANNEL_OFF when it is off', async () => {
    const pass = await kit.pass();
    const on = await detail(pass.id);
    expect(on.channels?.apple.on).toBe(true);

    const put = await api(`/passes/${pass.id}/channels`, {
      method: 'PUT',
      headers: { ...auth.admin(), 'content-type': 'application/json' },
      body: JSON.stringify({ channels: { apple: 'off' } }),
    });
    expect(put.status).toBe(200);
    const off = await detail(pass.id);
    expect(off.channels?.apple.on).toBe(false);
    expect(off.testPreview).toBe(false);
    await expectProblem(await app.request(off.downloadUrl ?? '', {}, kit.env), 404, 'CHANNEL_OFF');
  });
});
