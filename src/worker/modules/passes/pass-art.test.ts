import { describe, expect, it, vi } from 'vitest';
import { encodePng } from '../../../passkit/stamps/png.ts';
import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import type { PassJson, TemplateManifest } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { deletePassArt, passArt, passArtPrefix } from './pass-art.ts';
import type { AssetRow } from './repo-history-assets.ts';

const solid = (w: number, h: number, v: number) => {
  const data = new Uint8Array(w * h * 4).fill(v);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return encodePng({ width: w, height: h, data });
};
const portrait = (() => {
  const data = new Uint8Array(60 * 60 * 4);
  for (let i = 0; i < 3600; i++)
    data.set([(i % 60) * 4, 90 + (i % 7) * 20, 200 - (i % 60) * 3, 255], i * 4);
  return encodePng({ width: 60, height: 60, data });
})();
const BASE = { 'artwork@2x.png': solid(716, 896, 30), 'artwork@3x.png': solid(1074, 1344, 30) };

const manifest = {
  inputs: { type: 'object', properties: { name: { type: 'string' } } },
  art: {
    v: 1,
    layers: [
      {
        kind: 'photo',
        box: { x: 0, y: 0, w: 358, h: 304 },
        mask: { kind: 'ellipse', fade: { bottom: 96 } },
        treatment: 'duotone',
        fallback: { kind: 'initials', input: 'name' },
      },
    ],
  },
} as unknown as TemplateManifest;
const passJson = {
  backgroundColor: 'rgb(20,20,22)',
  foregroundColor: 'rgb(255,255,255)',
  labelColor: 'rgb(242,103,127)',
} as PassJson;
const template = {
  id: 'tpl',
  version: 'v1',
  orgId: null,
  origin: 'baked',
  manifest,
  passJson,
  styles: [],
  assets: Object.keys(BASE).map((name) => ({ name })),
} as unknown as ResolvedTemplate;
const registry = {
  openAsset: async (_t: ResolvedTemplate, name: string) =>
    new Response(BASE[name as keyof typeof BASE]).body as ReadableStream<Uint8Array>,
} as never;

function setup(photoBytes: Uint8Array | null = portrait) {
  const store = new Map<string, Uint8Array>();
  if (photoBytes) store.set('member-photos/o1/p1/x.png', photoBytes);
  const bucket = {
    get: vi.fn(async (k: string) => {
      const b = store.get(k);
      return b ? { arrayBuffer: async () => b.slice().buffer } : null;
    }),
    put: vi.fn(async (k: string, v: Uint8Array) => void store.set(k, v)),
    list: vi.fn(async ({ prefix }: { prefix: string }) => ({
      objects: [...store.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })),
    })),
    delete: vi.fn(async (keys: string[]) => {
      for (const k of keys) store.delete(k);
    }),
  };
  const log = { error: vi.fn() };
  const ctx = { env: { BUCKET: bucket }, log } as unknown as ServiceContext;
  const photo = { name: 'thumbnail@3x.png', r2Key: 'member-photos/o1/p1/x.png' } as AssetRow;
  const run = (name: string, withPhoto = true) =>
    passArt(
      ctx,
      { orgId: 'o1', passId: 'p1', personalization: { name } },
      template,
      registry,
      withPhoto ? photo : null,
      [],
    );
  return { bucket, log, store, run };
}

describe('passArt', () => {
  it('composes a different background with a photo than without, both under the pass prefix', async () => {
    const t = setup();
    const withPhoto = await t.run('Maya Chen');
    const without = await t.run('Maya Chen', false);
    expect(withPhoto.map((r) => r.name)).toEqual(['artwork@2x.png', 'artwork@3x.png']);
    expect(withPhoto[1]?.width).toBe(1074);
    expect(without[1]?.sha1).not.toBe(withPhoto[1]?.sha1);
    for (const r of [...withPhoto, ...without])
      expect(r.r2Key.startsWith(passArtPrefix('o1', 'p1'))).toBe(true);
    expect(withPhoto[1]?.size).toBeLessThan(400_000);
  });
  it('is stable across builds and a cache hit skips the render', async () => {
    const t = setup();
    const first = await t.run('Maya Chen');
    const puts = t.bucket.put.mock.calls.length;
    const second = await t.run('Maya Chen');
    expect(second.map((r) => r.sha1)).toEqual(first.map((r) => r.sha1));
    expect(t.bucket.put.mock.calls.length).toBe(puts);
  });
  it('keeps one generation per pass and deletes them with the pass', async () => {
    const t = setup();
    await t.run('Maya Chen', false);
    await t.run('Noor Ali', false);
    expect([...t.store.keys()].filter((k) => k.startsWith('pass-art/'))).toHaveLength(2);
    await deletePassArt(t.bucket as never, 'o1', 'p1');
    expect([...t.store.keys()].filter((k) => k.startsWith('pass-art/'))).toHaveLength(0);
  });
  it('issues with the base art and logs the code without values when the photo is broken', async () => {
    const t = setup(new Uint8Array([1, 2, 3, 4]));
    expect(await t.run('Maya Chen')).toEqual([]);
    expect(t.log.error).toHaveBeenCalledExactlyOnceWith('pass.art_fallback', {
      code: 'PASS_ART_FALLBACK',
      orgId: 'o1',
      templateId: 'tpl',
    });
  });
  it('does nothing for a template without an art block or with an uploaded artwork', async () => {
    const t = setup();
    const plain = { ...template, manifest: { ...manifest, art: undefined } } as ResolvedTemplate;
    const ctx = { env: { BUCKET: t.bucket }, log: t.log } as unknown as ServiceContext;
    const who = { orgId: 'o1', passId: 'p1', personalization: {} };
    expect(await passArt(ctx, who, plain, registry, null, [])).toEqual([]);
    expect(
      await passArt(ctx, who, template, registry, null, [{ name: 'artwork@2x.png' } as AssetRow]),
    ).toEqual([]);
  });
});
