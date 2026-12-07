import { describe, expect, it, vi } from 'vitest';
import { TRUE_TAG_DROPPED } from '../../../passkit/art/render.ts';
import { encodePng } from '../../../passkit/stamps/png.ts';
import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import type { PassJson, TemplateManifest } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { passArt } from './pass-art.ts';
import type { AssetRow } from './repo-history-assets.ts';

vi.mock('./repo-read-pass.ts', () => ({ getPass: async () => ({ version: 4 }) }));
const fault = vi.hoisted(() => ({ mode: 'none' as 'none' | 'renderArt' | 'artwork' }));
vi.mock('../../../passkit/art/render.ts', async (orig) => {
  const real = await orig<typeof import('../../../passkit/art/render.ts')>();
  return {
    ...real,
    renderArt: (...a: Parameters<typeof real.renderArt>) => {
      if (fault.mode === 'renderArt') a[3]?.(real.TRUE_TAG_DROPPED);
      return real.renderArt(...a);
    },
  };
});
vi.mock('../../../passkit/art/marks.ts', async (orig) => {
  const real = await orig<typeof import('../../../passkit/art/marks.ts')>();
  const { ArtBudgetError } = await import('../../../passkit/art/render.ts');
  return {
    ...real,
    renderMarkedArtwork: (...a: Parameters<typeof real.renderMarkedArtwork>) => {
      if (fault.mode === 'artwork') throw new ArtBudgetError('over');
      return real.renderMarkedArtwork(...a);
    },
  };
});

const solid = (w: number, h: number, v: number) => {
  const data = new Uint8Array(w * h * 4).fill(v);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return encodePng({ width: w, height: h, data });
};
const BASE = {
  'artwork@2x.png': solid(716, 896, 30),
  'artwork@3x.png': solid(1074, 1344, 30),
  'thumbnail@2x.png': solid(180, 180, 120),
  'thumbnail@3x.png': solid(270, 270, 120),
};
const artBlock = {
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
};
const manifestOf = (codes: string[] | undefined, art = false) =>
  ({
    inputs: { type: 'object', properties: { name: { type: 'string' } } },
    ...(art ? { art: artBlock } : {}),
    ...(codes ? { scan: { acceptedCodes: codes } } : {}),
  }) as unknown as TemplateManifest;
const passJson = {
  backgroundColor: 'rgb(20,20,22)',
  foregroundColor: 'rgb(255,255,255)',
  labelColor: 'rgb(242,103,127)',
} as PassJson;
const tpl = (names: string[], manifest: TemplateManifest) =>
  ({
    id: 'tpl',
    version: 'v1',
    orgId: null,
    origin: 'baked',
    manifest,
    passJson,
    styles: [],
    assets: names.map((name) => ({ name, sha1: name })),
  }) as unknown as ResolvedTemplate;
const registry = {
  openAsset: async (_t: ResolvedTemplate, name: string) =>
    new Response(BASE[name as keyof typeof BASE]).body as ReadableStream<Uint8Array>,
} as never;

const POSTER = ['artwork@2x.png', 'artwork@3x.png'];
const THUMB = ['thumbnail@2x.png', 'thumbnail@3x.png'];
const SECURE = ['secure-nfc'];

function setup() {
  const store = new Map<string, Uint8Array>();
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
  const send = vi.fn(async () => undefined);
  const ctx = () =>
    ({ env: { BUCKET: bucket, DB: {}, JOBS: { send } }, log }) as unknown as ServiceContext;
  const run = (
    c: ServiceContext,
    t: ResolvedTemplate,
    rolling: boolean,
    passId = 'p1',
    overrides: AssetRow[] = [],
  ) =>
    passArt(
      c,
      { orgId: 'o1', passId, personalization: { name: 'Maya Chen' }, rolling },
      t,
      registry,
      null,
      overrides,
    );
  return { bucket, log, store, ctx, run, send };
}

describe('passArt with the TrueTag mark', () => {
  it('marks the shared poster variant of a secure-only template, rolling or not', async () => {
    const t = setup();
    const plain = tpl(POSTER, manifestOf(undefined));
    const secure = tpl(POSTER, manifestOf(SECURE));
    expect(await t.run(t.ctx(), plain, false)).toEqual([]);
    const tagOnly = await t.run(t.ctx(), secure, false);
    const both = await t.run(t.ctx(), secure, true);
    expect(tagOnly.map((r) => r.name)).toEqual(POSTER);
    expect(tagOnly[0]?.r2Key.startsWith('pass-art/o1/_variants/')).toBe(true);
    expect(both[0]?.sha1).not.toBe(tagOnly[0]?.sha1);
    const again = await t.run(t.ctx(), secure, false, 'p2');
    expect(again.map((r) => r.r2Key)).toEqual(tagOnly.map((r) => r.r2Key));
  });

  it('leaves a template that takes Basic tags unmarked, and makes no R2 call', async () => {
    const t = setup();
    for (const codes of [['basic-nfc'], ['basic-nfc', 'secure-nfc'], []])
      expect(await t.run(t.ctx(), tpl(POSTER, manifestOf(codes)), false)).toEqual([]);
    expect(t.bucket.get).not.toHaveBeenCalled();
    expect(t.bucket.put).not.toHaveBeenCalled();
  });

  it('draws the same bytes twice', async () => {
    const a = setup();
    const b = setup();
    const secure = tpl(POSTER, manifestOf(SECURE));
    const first = await a.run(a.ctx(), secure, true);
    const second = await b.run(b.ctx(), secure, true);
    expect(second.map((r) => r.sha1)).toEqual(first.map((r) => r.sha1));
    expect(second.map((r) => r.r2Key)).toEqual(first.map((r) => r.r2Key));
  });

  it('badges the thumbnail: shared for the template, under the pass prefix for a holder own', async () => {
    const t = setup();
    const secure = tpl(THUMB, manifestOf(SECURE));
    const shared = await t.run(t.ctx(), secure, false);
    expect(shared.map((r) => r.name)).toEqual(THUMB);
    expect(shared[0]?.r2Key.startsWith('pass-art/o1/_variants/badge-')).toBe(true);
    t.store.set('own/p7/thumb@2x', solid(180, 180, 90));
    const own = await t.run(t.ctx(), secure, false, 'p7', [
      { name: 'thumbnail@2x.png', r2Key: 'own/p7/thumb@2x' } as AssetRow,
    ]);
    expect(own.map((r) => r.name)).toEqual(['thumbnail@2x.png']);
    expect(own[0]?.r2Key.startsWith('pass-art/o1/p7/badge-')).toBe(true);
    const both = await t.run(t.ctx(), secure, true);
    expect(both[0]?.sha1).not.toBe(shared[0]?.sha1);
  });

  it('marks the composed art of a template with an art block, and not without the mark', async () => {
    const t = setup();
    const plain = await t.run(t.ctx(), tpl(POSTER, manifestOf(undefined, true)), false);
    const marked = await t.run(t.ctx(), tpl(POSTER, manifestOf(SECURE, true)), false);
    expect(marked.map((r) => r.name)).toEqual(plain.map((r) => r.name));
    expect(marked[0]?.sha1).not.toBe(plain[0]?.sha1);
  });

  it('queues the rebuild of a marked pass that does not roll when the render is deferred', async () => {
    const t = setup();
    const c = t.ctx();
    await t.run(c, tpl(POSTER, manifestOf(SECURE)), false, 'p1');
    await t.run(c, tpl(THUMB, manifestOf(SECURE)), false, 'p1');
    const other = {
      ...tpl(POSTER, manifestOf(SECURE)),
      passJson: { ...passJson, backgroundColor: 'rgb(240,240,240)' },
    } as ResolvedTemplate;
    expect(await t.run(c, other, false, 'p2')).toEqual([]);
    expect(t.send).toHaveBeenCalledExactlyOnceWith(
      { kind: 'channel.apple_bump', passId: 'p2', version: 5 },
      undefined,
    );
  });

  it('logs the dropped mark under the code the compositor reports', async () => {
    const t = setup();
    fault.mode = 'renderArt';
    try {
      await t.run(t.ctx(), tpl(POSTER, manifestOf(SECURE, true)), false);
    } finally {
      fault.mode = 'none';
    }
    expect(t.log.warn).toHaveBeenCalledWith('pass.art_true_tag_dropped', {
      code: TRUE_TAG_DROPPED,
      orgId: 'o1',
    });
    expect(TRUE_TAG_DROPPED).toBe('PASS_ART_TRUE_TAG_DROPPED');
  });

  it('logs the drop and ships plain art when a marked variant is over budget', async () => {
    const t = setup();
    fault.mode = 'artwork';
    try {
      expect(await t.run(t.ctx(), tpl(POSTER, manifestOf(SECURE)), true)).toEqual([]);
    } finally {
      fault.mode = 'none';
    }
    expect(t.log.warn).toHaveBeenCalledWith('pass.art_true_tag_dropped', {
      code: 'PASS_ART_TRUE_TAG_DROPPED',
      orgId: 'o1',
    });
    expect(t.log.warn).toHaveBeenCalledWith('pass.art_live_code_dropped', {
      code: 'PASS_ART_LIVE_CODE_DROPPED',
      orgId: 'o1',
    });
    expect(t.bucket.put).not.toHaveBeenCalled();
  });

  it('defers a marked pass that does not roll when its art-block render is refused', async () => {
    const t = setup();
    const c = t.ctx();
    const shade = (v: number) =>
      ({
        ...tpl(POSTER, manifestOf(SECURE, true)),
        passJson: { ...passJson, backgroundColor: `rgb(${v},${v},${v})` },
      }) as ResolvedTemplate;
    await t.run(c, shade(20), false, 'p1');
    await t.run(c, shade(60), false, 'p1');
    expect(await t.run(c, shade(240), false, 'p2')).toEqual([]);
    expect(t.send).toHaveBeenCalledExactlyOnceWith(
      { kind: 'channel.apple_bump', passId: 'p2', version: 5 },
      undefined,
    );
  });
});
