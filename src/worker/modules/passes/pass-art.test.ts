import { describe, expect, it, vi } from 'vitest';
import { encodePng } from '../../../passkit/stamps/png.ts';
import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import type { PassJson, TemplateManifest } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { deletePassArt, passArt } from './pass-art.ts';
import { passArtPrefix } from './pass-art-prefix.ts';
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
        treatment: 'natural',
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
  const log = { error: vi.fn(), warn: vi.fn() };
  const ctx = { env: { BUCKET: bucket }, log } as unknown as ServiceContext;
  const photoRow = (sha1: string) =>
    ({ name: 'thumbnail@3x.png', r2Key: 'member-photos/o1/p1/x.png', sha1 }) as AssetRow;
  const run = (name: string, withPhoto: boolean | string = true) =>
    passArt(
      ctx,
      { orgId: 'o1', passId: 'p1', personalization: { name } },
      template,
      registry,
      withPhoto === false ? null : photoRow(withPhoto === true ? 'a'.repeat(40) : withPhoto),
      [],
    );
  return { bucket, log, store, run };
}

const artKeys = (store: Map<string, Uint8Array>) =>
  [...store.keys()].filter((k) => k.startsWith('pass-art/'));

// The pass size against the real template and a photo-sized fixture: src/passkit/art/pass-size.test.ts.
describe('passArt', () => {
  it('ships a photo at @2x and the fallback at both scales, under the pass prefix', async () => {
    const t = setup();
    const withPhoto = await t.run('Maya Chen');
    const without = await t.run('Maya Chen', false);
    expect(withPhoto.map((r) => r.name)).toEqual(['artwork@2x.png']);
    expect(withPhoto[0]?.width).toBe(716);
    expect(without.map((r) => r.name)).toEqual(['artwork@2x.png', 'artwork@3x.png']);
    expect(without[0]?.sha1).not.toBe(withPhoto[0]?.sha1);
    for (const r of [...withPhoto, ...without])
      expect(r.r2Key.startsWith(passArtPrefix('o1', 'p1'))).toBe(true);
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
    expect(artKeys(t.store)).toHaveLength(2);
    await deletePassArt(t.bucket as never, 'o1', 'p1');
    expect(artKeys(t.store)).toHaveLength(0);
  });
  it('ships the base art, clears the old art and logs a code when the photo is broken', async () => {
    const t = setup();
    await t.run('Maya Chen');
    t.store.set('member-photos/o1/p1/x.png', new Uint8Array([1, 2, 3, 4]));
    expect(await t.run('Maya Chen')).toEqual([]);
    expect(artKeys(t.store)).toEqual([]);
    expect(t.log.error).toHaveBeenCalledExactlyOnceWith('pass.art_fallback', {
      code: 'PASS_ART_DECODE',
      orgId: 'o1',
      templateId: 'tpl',
    });
  });
  it('logs a store failure under its own code', async () => {
    const t = setup();
    t.bucket.put.mockRejectedValueOnce(new Error('r2 down'));
    expect(await t.run('Maya Chen')).toEqual([]);
    expect(t.log.error).toHaveBeenCalledWith(
      'pass.art_fallback',
      expect.objectContaining({ code: 'PASS_ART_STORE' }),
    );
  });
  it('defers renders past the budget of one request and keeps the earlier art of the same photo', async () => {
    const t = setup();
    expect(await t.run('Ana Ruiz', false)).toHaveLength(2);
    const ben = await t.run('Ben Ode', false);
    expect(await t.run('Cy Park', false)).toEqual(ben);
    expect(artKeys(t.store).sort()).toEqual(ben.map((r) => r.r2Key).sort());
    expect(t.log.warn).toHaveBeenCalledWith('pass.art_deferred', {
      code: 'PASS_ART_DEFERRED',
      orgId: 'o1',
    });
  });
  it('a deferred build never keeps art of another photo', async () => {
    const t = setup();
    await t.run('Ana Ruiz');
    await t.run('Ana Ruiz', false);
    expect(await t.run('Ana Ruiz', 'b'.repeat(40))).toEqual([]);
    expect(artKeys(t.store)).toEqual([]);
  });
  it('makes no R2 call without an art block and clears the art when an artwork is uploaded', async () => {
    const t = setup();
    await t.run('Maya Chen');
    t.bucket.get.mockClear();
    t.bucket.list.mockClear();
    const plain = { ...template, manifest: { ...manifest, art: undefined } } as ResolvedTemplate;
    const ctx = { env: { BUCKET: t.bucket }, log: t.log } as unknown as ServiceContext;
    const who = { orgId: 'o1', passId: 'p1', personalization: {} };
    expect(await passArt(ctx, who, plain, registry, null, [])).toEqual([]);
    expect(t.bucket.get).not.toHaveBeenCalled();
    expect(t.bucket.list).not.toHaveBeenCalled();
    expect(
      await passArt(ctx, who, template, registry, null, [{ name: 'artwork@2x.png' } as AssetRow]),
    ).toEqual([]);
    expect(artKeys(t.store)).toEqual([]);
  });
});
