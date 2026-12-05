import { describe, expect, it, vi } from 'vitest';
import { encodePng } from '../../../passkit/stamps/png.ts';
import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import type { PassJson, TemplateManifest } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { passArt } from './pass-art.ts';
import type { AssetRow } from './repo-history-assets.ts';

const passState = vi.hoisted(() => ({ row: { version: 4 } as { version: number } | null }));
vi.mock('./repo-read-pass.ts', () => ({ getPass: async () => passState.row }));
const dropState = vi.hoisted(() => ({ drop: false }));
vi.mock('../../../passkit/art/render.ts', async (orig) => {
  const real = await orig<typeof import('../../../passkit/art/render.ts')>();
  return {
    ...real,
    renderArt: (...a: Parameters<typeof real.renderArt>) => {
      if (dropState.drop) a[3]?.(real.LIVE_CODE_DROPPED);
      return real.renderArt(...a);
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
const artManifest = {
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
    passId: string,
    rolling: boolean,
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

const posterless = tpl(['artwork@2x.png', 'artwork@3x.png'], {} as TemplateManifest);
const legacy = tpl(['thumbnail@2x.png', 'thumbnail@3x.png'], {} as TemplateManifest);
const withArt = tpl(['artwork@2x.png', 'artwork@3x.png'], artManifest);

describe('passArt with LiveCode', () => {
  it('marks the composed art of a rolling pass and not a plain one', async () => {
    const t = setup();
    const plain = await t.run(t.ctx(), withArt, 'p1', false);
    const rolling = await t.run(t.ctx(), withArt, 'p1', true);
    expect(rolling.map((r) => r.name)).toEqual(plain.map((r) => r.name));
    expect(rolling[0]?.sha1).not.toBe(plain[0]?.sha1);
  });

  it('shares one art-less poster variant across passes of a template, within the budget', async () => {
    const t = setup();
    const c = t.ctx();
    const rows = [];
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5'])
      rows.push(await t.run(c, posterless, id, true));
    expect(rows[0]?.map((r) => r.name)).toEqual(['artwork@2x.png', 'artwork@3x.png']);
    for (const r of rows) expect(r.map((x) => x.r2Key)).toEqual(rows[0]?.map((x) => x.r2Key));
    expect(rows[0]?.[0]?.r2Key.startsWith('pass-art/o1/_variants/')).toBe(true);
    expect(t.bucket.put).toHaveBeenCalledTimes(2);
    expect(t.log.warn).not.toHaveBeenCalled();
  });

  it('defers a fresh render once the request budget is spent and adds the mark next build', async () => {
    const t = setup();
    const other = {
      ...posterless,
      passJson: {
        ...passJson,
        backgroundColor: 'rgb(240,240,240)',
        foregroundColor: 'rgb(10,10,10)',
      },
    } as ResolvedTemplate;
    const c = t.ctx();
    expect((await t.run(c, posterless, 'p1', true)).length).toBeGreaterThan(0);
    expect((await t.run(c, legacy, 'p1', true)).length).toBeGreaterThan(0);
    expect(await t.run(c, other, 'p2', true)).toEqual([]);
    expect(t.log.warn).toHaveBeenCalledWith('pass.art_deferred', {
      code: 'PASS_ART_DEFERRED',
      orgId: 'o1',
    });
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.send).toHaveBeenCalledWith(
      { kind: 'channel.apple_bump', passId: 'p2', version: 5 },
      undefined,
    );
    expect((await t.run(t.ctx(), other, 'p2', true)).length).toBeGreaterThan(0);
  });

  it('queues a delayed rebuild when the pass has no row yet, and keeps the art if the queue fails', async () => {
    const t = setup();
    const c = t.ctx();
    await t.run(c, posterless, 'p1', true);
    await t.run(c, legacy, 'p1', true);
    passState.row = null;
    try {
      await t.run(c, withArt, 'p9', true);
      expect(t.send).toHaveBeenCalledWith(
        { kind: 'channel.apple_bump', passId: 'p9', version: 1 },
        { delaySeconds: 60 },
      );
      t.send.mockRejectedValueOnce(new Error('down'));
      await expect(t.run(c, withArt, 'p9', true)).resolves.toBeDefined();
      expect(t.log.error).toHaveBeenCalledWith(
        'pass.art_rebuild_enqueue_failed',
        expect.objectContaining({ code: 'PASS_ART_REBUILD_ENQUEUE' }),
      );
    } finally {
      passState.row = { version: 4 };
    }
  });

  it('queues no rebuild for a deferral of a pass that does not roll', async () => {
    const t = setup();
    const c = t.ctx();
    await t.run(c, withArt, 'p1', false);
    await t.run(c, withArt, 'p2', false);
    await t.run(c, withArt, 'p3', false);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('badges the thumbnail of a legacy front', async () => {
    const t = setup();
    const rows = await t.run(t.ctx(), legacy, 'p1', true);
    expect(rows.map((r) => r.name)).toEqual(['thumbnail@2x.png', 'thumbnail@3x.png']);
    expect(rows[0]?.width).toBe(180);
    expect(rows[0]?.r2Key.startsWith('pass-art/o1/_variants/')).toBe(true);
  });

  it('makes no R2 call for a pass that does not roll', async () => {
    const t = setup();
    expect(await t.run(t.ctx(), posterless, 'p1', false)).toEqual([]);
    expect(await t.run(t.ctx(), legacy, 'p1', false)).toEqual([]);
    expect(t.bucket.put).not.toHaveBeenCalled();
    expect(t.bucket.get).not.toHaveBeenCalled();
  });

  it('logs the dropped lockup under its code', async () => {
    const t = setup();
    dropState.drop = true;
    try {
      await t.run(t.ctx(), withArt, 'p1', true);
    } finally {
      dropState.drop = false;
    }
    expect(t.log.warn).toHaveBeenCalledWith('pass.art_live_code_dropped', {
      code: 'PASS_ART_LIVE_CODE_DROPPED',
      orgId: 'o1',
    });
  });
});
