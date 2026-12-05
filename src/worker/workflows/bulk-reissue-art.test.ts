import { beforeAll, describe, expect, it } from 'vitest';
import { makeTemplate, type TestTemplate } from '../../../test/helpers/index.ts';
import { crc32 } from '../../passkit/index.ts';
import { sha1Hex } from '../../passkit/sign/index.ts';
import { InMemoryTemplateRegistry } from '../../passkit/template/in-memory-registry.ts';
import type { TemplateManifest } from '../../passkit/types.ts';
import { ART_MISS_BUDGET } from '../modules/passes/pass-art.ts';
import { passArtPrefix } from '../modules/passes/pass-art-prefix.ts';
import { type Kit, setupKit } from '../modules/passes/pass-test-fixtures.ts';
import { insertWorkflowRun } from '../modules/passes/repo.ts';
import { makePng } from '../modules/templates/package/fixtures.ts';
import { run } from '../platform/db.ts';
import { runBulkReissue } from './bulk-reissue.ts';

const PASSES = 14;
const PHOTO = makePng(270, 270);
const ART: NonNullable<TemplateManifest['art']> = {
  v: 1,
  layers: [
    {
      kind: 'photo',
      box: { x: 0, y: 0, w: 358, h: 304 },
      mask: { kind: 'rect', fade: { bottom: 120 } },
      treatment: 'natural',
      fallback: { kind: 'initials', input: 'memberName' },
    },
  ],
} as NonNullable<TemplateManifest['art']>;

function artTemplate(id: string): TestTemplate {
  const { resolved } = makeTemplate({ id });
  const registry = new InMemoryTemplateRegistry();
  const added = registry.add({
    id,
    orgId: null,
    version: 'v1',
    manifest: resolved.manifest,
    passJson: resolved.passJson,
    assets: {
      'icon.png': makePng(29, 29),
      'artwork@2x.png': makePng(716, 896),
      'artwork@3x.png': makePng(1074, 1344),
    },
  });
  return { resolved: added, registry };
}

let kit: Kit;
const ids: string[] = [];
beforeAll(async () => {
  kit = await setupKit({ template: artTemplate });
  // The passes are created before the art block, so creating them renders nothing.
  for (let i = 0; i < PASSES; i++) ids.push((await kit.pass({ memberName: `Holder ${i}` })).id);
  (kit.template.manifest as TemplateManifest).art = ART;
  const sha1 = await sha1Hex(PHOTO);
  for (const passId of ids) {
    const key = `member-photos/${kit.org.id}/${passId}/${sha1}.png`;
    await kit.env.BUCKET.put(key, PHOTO);
    await run(
      kit.env.DB,
      `INSERT INTO member_photos (pass_id, org_id, r2_key, sha1, size, crc32, include_in_pass, version, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 'v1', 5)`,
      [passId, kit.org.id, key, sha1, PHOTO.length, crc32(PHOTO)],
    );
  }
}, 120_000);

describe('bulk reissue with composed art', () => {
  it('renders every photo pass, a page ending early once its renders are spent', async () => {
    expect(PASSES).toBeGreaterThan(2 * ART_MISS_BUDGET.job);
    const pages: string[] = [];
    const step = {
      do: async (name: string, a: unknown, b?: unknown) => {
        if (name.startsWith('page-')) pages.push(name);
        return ((typeof a === 'function' ? a : b) as () => Promise<unknown>)();
      },
    } as unknown as Parameters<typeof runBulkReissue>[3];
    const instanceId = `bulk-${kit.fx.ids.token(6)}`;
    await insertWorkflowRun(kit.env.DB, {
      instanceId,
      kind: 'bulk_reissue',
      orgId: kit.org.id,
      targetId: instanceId,
      now: kit.clock.now(),
    });
    const params = {
      templateId: kit.template.id,
      version: null,
      orgId: kit.org.id,
      mode: 'live' as const,
      cause: 'resign' as const,
    };
    const totals = await runBulkReissue(kit.env, instanceId, params, step);
    expect(totals).toMatchObject({ changed: PASSES, failed: 0 });
    expect(pages.length).toBeGreaterThanOrEqual(Math.ceil(PASSES / ART_MISS_BUDGET.job));
    const photoTag = (await sha1Hex(PHOTO)).slice(0, 16);
    for (const passId of ids) {
      const { objects } = await kit.env.BUCKET.list({ prefix: passArtPrefix(kit.org.id, passId) });
      expect(objects.map((o) => o.key.split('/').pop()?.split('-')[0])).toEqual([photoTag]);
    }
  }, 120_000);
});
