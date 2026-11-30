import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { toBase64 } from '../../../shared/designer-ops/images.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { makePng } from '../templates/package/fixtures.ts';
import { sha1Hex } from '../templates/package/hash.ts';
import { loadRunImages } from './images.ts';
import { buildRequest } from './model/request.ts';

const STORE = 'baked:starter-store-card';
let kit: Kit;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;
let n = 0;

beforeEach(async () => {
  kit = await setupKit();
  for (const table of ['ai_images', 'ai_run_messages', 'ai_runs', 'ai_threads'])
    await run(kit.env.DB, `DELETE FROM ${table}`);
  await run(kit.env.DB, `DELETE FROM settings WHERE key LIKE 'ai.%' OR key = 'assistant.enabled'`);
  clearSettingsCache(kit.env.DB);
  auth = await setupTenantTestAuth(kit);
  app = createApp({ stores: auth.stores, clock: kit.clock });
  kit.env.ANTHROPIC_API_KEY = 'test-key';
  kit.env.AI_ASSIST = { create: vi.fn(async () => ({})), get: vi.fn() } as never;
});

const url = (path: string) => `https://wallet.test/api/v1/assistant${path}`;
const post = (path: string, body: unknown, headers: Record<string, string> = auth.admin()) =>
  app.request(
    url(path),
    {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    kit.env,
  );
const json = async (res: Response) => (await res.json()) as Record<string, any>;

/** A PNG header with the given size; the signature and IHDR are all the server reads. */
function png(width = 512, height = 512, extra = 0): string {
  const b = new Uint8Array(33 + extra);
  b.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const v = new DataView(b.buffer);
  v.setUint32(16, width);
  v.setUint32(20, height);
  return btoa(String.fromCharCode(...b.subarray(0, 33))) + btoa('x'.repeat(extra));
}
const upload = async (data = png(), headers?: Record<string, string>) =>
  post('/images', { orgId: kit.org.id, data }, headers);
const start = (ids?: string[], headers?: Record<string, string>) =>
  post(
    '/runs',
    {
      orgId: kit.org.id,
      target: { kind: 'new' },
      message: 'A loyalty card',
      ...(ids ? { imageAssetIds: ids } : {}),
    },
    { 'idempotency-key': `k-${++n}`, ...(headers ?? auth.admin()) },
  );

describe('POST /assistant/images', () => {
  it('stores a PNG for the caller', async () => {
    const res = await upload();
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body).toMatchObject({ width: 512, height: 512 });
    expect(
      await kit.env.BUCKET.get(`assistant-images/${kit.org.id}/${body.id}.png`),
    ).not.toBeNull();
  });

  it('refuses a file that is not a PNG', async () => {
    const res = await upload(btoa('GIF89a not a png at all, long enough to look like a file'));
    expect(res.status).toBe(422);
    expect((await json(res)).code).toBe('AI_IMAGE_TYPE');
  });

  it('refuses a PNG that declares more than 4096 px a side', async () => {
    for (const data of [png(4097, 100), png(100, 4097)]) {
      const res = await upload(data);
      expect(res.status).toBe(422);
      expect((await json(res)).code).toBe('AI_IMAGE_DIMENSIONS');
    }
    expect((await upload(png(4096, 4096))).status).toBe(201);
  });

  it('leaves no object when the row cannot be written', async () => {
    await run(
      kit.env.DB,
      `CREATE TRIGGER ai_images_block BEFORE INSERT ON ai_images BEGIN SELECT RAISE(ABORT, 'blocked'); END`,
    );
    const before = (await kit.env.BUCKET.list({ prefix: 'assistant-images/' })).objects.length;
    try {
      const res = await upload();
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect((await kit.env.BUCKET.list({ prefix: 'assistant-images/' })).objects).toHaveLength(
        before,
      );
    } finally {
      await run(kit.env.DB, 'DROP TRIGGER ai_images_block');
    }
  });

  it('refuses an image over 2 MB', async () => {
    const res = await upload(png(512, 512, 2.1 * 1024 * 1024));
    expect(res.status).toBe(422);
    expect((await json(res)).code).toBe('AI_IMAGE_TOO_LARGE');
  });
});

describe('POST /assistant/runs with imageAssetIds', () => {
  it('claims the images for the run', async () => {
    const a = (await json(await upload())).id;
    const b = (await json(await upload())).id;
    const res = await start([a, b]);
    expect(res.status).toBe(202);
    const { runId } = await json(res);
    const rows = await kit.env.DB.prepare('SELECT run_id FROM ai_images').all<{ run_id: string }>();
    expect(rows.results.map((r) => r.run_id)).toEqual([runId, runId]);
  });

  it('refuses a third image', async () => {
    const ids = [(await json(await upload())).id, (await json(await upload())).id, 'x'];
    expect((await start(ids)).status).toBe(422);
  });

  it("refuses another member's image and one a run already holds", async () => {
    const mine = (await json(await upload())).id;
    const user = await makeUser(kit.fx);
    const session = await makeSession(kit.fx, { userId: user.id });
    await grantKitMembership(kit, kit.org.id, user.id, ['org_admin']);
    const other = { ...session.headers, origin: 'https://wallet.test' };
    const foreign = await start([mine], other);
    expect(foreign.status).toBe(404);
    expect((await json(foreign)).code).toBe('AI_IMAGE_NOT_FOUND');
    expect((await start([mine])).status).toBe(202);
    const reused = await start([mine]);
    expect((await json(reused)).code).toBe('AI_IMAGE_NOT_FOUND');
  });

  it('gives the loop the run images as draft files and model blocks', async () => {
    const id = (await json(await upload())).id;
    const { runId } = await json(await start([id]));
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    const [image] = await loadRunImages(ctx, kit.org.id, runId);
    expect(image?.name).toBe('image1.png');
    expect(image?.asset).toMatchObject({ name: 'image1.png', width: 512, height: 512 });
    const req = buildRequest({
      orgContext: 'ctx',
      description: 'd',
      images: [image?.modelBase64 as string],
      turns: [],
      maxTokens: 10,
    });
    const first = req.messages[0]?.content as { type: string }[];
    expect(first.map((b) => b.type)).toEqual(['text', 'text', 'image']);
  });
});

describe('GET /assistant/runs/{id}', () => {
  const get = (id: string) =>
    app.request(url(`/runs/${id}?orgId=${kit.org.id}`), { headers: auth.admin() }, kit.env);

  it('has no preview before a draft', async () => {
    const { runId } = await json(await start());
    const body = await json(await get(runId));
    expect(body).toMatchObject({ preview: null, result: null, summary: null });
  });

  it('returns the preview, result ids and summary rows once a create is done', async () => {
    const { runId } = await json(await start());
    await run(
      kit.env.DB,
      `UPDATE ai_runs SET status = 'done', credits_charged = 3, draft = ? WHERE id = ?`,
      [
        JSON.stringify({
          base: { blueprintId: STORE },
          ops: [],
          testInput: { holder: 'Ada', cardNumber: '0001' },
          applied: { templateId: 'tpl-r', releaseId: 'rel-1', passId: 'pass-1' },
        }),
        runId,
      ],
    );
    await run(kit.env.DB, `UPDATE ai_threads SET result_template_id = 'tpl-r'`);
    const body = await json(await get(runId));
    expect(body.preview?.layout).toBeTruthy();
    expect(body.result).toEqual({
      templateId: 'tpl-r',
      testReleaseId: 'rel-1',
      testPassId: 'pass-1',
    });
    const rows = body.summary as { label: string; value: string }[];
    expect(rows.map((r) => r.label)).toEqual(['Blueprint', 'Fields', 'Images', 'Credits']);
    expect(rows.at(-1)?.value).toBe('3');
  });
});

describe('the preview shows the base template files', () => {
  const get = (id: string) =>
    app.request(url(`/runs/${id}?orgId=${kit.org.id}`), { headers: auth.admin() }, kit.env);

  /** An org template from the blueprint, with a saved logo.png in its only version. */
  async function templateWithLogo() {
    const id = 'tpl-logo';
    const saved = makePng(240, 80);
    const key = `assistant-test/${id}/logo.png`;
    await kit.env.BUCKET.put(key, saved);
    const assets = [
      {
        name: 'logo.png',
        slot: 'logo',
        scale: 1,
        size: saved.length,
        width: 240,
        height: 80,
        sha1: await sha1Hex(saved),
        source: { kind: 'r2', key },
      },
    ];
    await run(kit.env.DB, 'DELETE FROM templates WHERE id = ?', [id]);
    await run(
      kit.env.DB,
      `INSERT INTO templates (id, org_id, slug, name, origin, active_version, head_version, status, styles,
         created_at, updated_at)
       SELECT ?, ?, 'with-logo', 'With logo', 'uploaded', active_version, head_version, 'active', styles, 1, 1
       FROM templates WHERE id = ?`,
      [id, kit.org.id, STORE],
    );
    await run(
      kit.env.DB,
      `INSERT INTO template_versions (template_id, version, build_key, manifest, pass_json, assets, report,
         created_at)
       SELECT ?, version, build_key, manifest, pass_json, ?, report, 1 FROM template_versions
       WHERE template_id = ?`,
      [id, JSON.stringify(assets), STORE],
    );
    const row = await first<{ version: string }>(
      kit.env.DB,
      'SELECT version FROM template_versions WHERE template_id = ?',
      [id],
    );
    return { id, version: row?.version as string, saved };
  }

  const setDraft = async (draft: unknown) => {
    const { runId } = await json(await start());
    await run(kit.env.DB, `UPDATE ai_runs SET status = 'done', draft = ? WHERE id = ?`, [
      JSON.stringify(draft),
      runId,
    ]);
    return runId as string;
  };

  it('previews the saved logo with no uploads, and an uploaded image overrides the slot', async () => {
    const t = await templateWithLogo();
    const base = { templateId: t.id, version: t.version };
    const plain = await json(await get(await setDraft({ base, ops: [] })));
    expect(plain.preview.images.logo.src).toBe(`data:image/png;base64,${toBase64(t.saved)}`);

    const mine = makePng(320, 100);
    const over = await json(
      await get(
        await setDraft({
          base,
          ops: [{ op: 'image', slot: 'logo', asset: { name: 'image1.png' } }],
          assets: [
            {
              name: 'image1.png',
              slot: 'logo',
              scale: 2,
              size: mine.length,
              width: 320,
              height: 100,
              upload: toBase64(mine),
            },
          ],
        }),
      ),
    );
    const src = over.preview.images.logo.src as string;
    expect(src).toContain(toBase64(mine));
    expect(src).not.toContain(toBase64(t.saved));
  });
});
