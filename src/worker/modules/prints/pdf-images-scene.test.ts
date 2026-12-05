import { unzlibSync } from 'fflate';
import { PDFDocument, PDFName, type PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { Scene, SceneImage } from '../../../passkit/print/scene.ts';
import { bulkScenes, embedBulk } from './pdf-images-bulk.ts';
import { embedSceneImages, gradientShading, largestBoxes } from './pdf-images-scene.ts';
import { makePng } from './pdf-png-fixtures.ts';
import { type ImageSource, MAX_DISTINCT_IMAGES } from './pdf-render.ts';

const image = (ref: string, w: number, h: number, extra: Partial<SceneImage> = {}): SceneImage => ({
  type: 'image',
  ref,
  x: 0,
  y: 0,
  w,
  h,
  fit: 'cover',
  ...extra,
});
const sceneOf = (...items: SceneImage[]): Scene => ({
  pages: [{ wMm: 100, hMm: 60, face: 'solo', items }],
  lossy: false,
});
const source = (id: string, size = 400): ImageSource => ({
  id,
  bytes: makePng({ width: size, height: size, type: 2 }),
});
const dict = (doc: PDFDocument, ref: PDFRawStream['dict'] | unknown) =>
  (doc.context.lookup(ref as never) as PDFRawStream).dict;

describe('scene images', () => {
  it('decodes one image once for three boxes, at the largest', async () => {
    const doc = await PDFDocument.create();
    const scene = sceneOf(image('a', 20, 20), image('a', 80, 80), image('a', 40, 40));
    const out = embedSceneImages(doc, [scene], new Map([['a', source('etag-a')]]), { dpi: 150 });
    const pics = (scene.pages[0]?.items ?? []).map((i) => out.pictureOf(i as SceneImage));
    expect(out.stats.decodes).toBe(1);
    expect(new Set(pics.map((p) => p?.ref)).size).toBe(1);
    // 80 mm at 150 dpi is 472 px: the 400 px file is not scaled up.
    expect(pics[0]?.width).toBe(400);
    expect(largestBoxes([scene], () => 'x').get('x')).toEqual({ wMm: 80, hMm: 80, mode: 'cover' });
    // Three 30 mm boxes at 150 dpi need 177 px: decoded once, shrunk to that.
    const small = sceneOf(image('a', 30, 30), image('a', 10, 10));
    const shrunk = embedSceneImages(doc, [small], new Map([['a', source('etag-a')]]), { dpi: 150 });
    expect(shrunk.pictureOf(small.pages[0]?.items[1] as SceneImage)?.width).toBe(177);
    expect(shrunk.stats.decodes).toBe(1);
  });

  it('picks the use that needs the most pixels, not the largest area', async () => {
    const doc = await PDFDocument.create();
    const wide = { id: 'wide', bytes: makePng({ width: 2000, height: 500, type: 2 }) };
    const cover = image('a', 20, 20);
    const contain = image('a', 30, 30, { fit: 'contain' });
    const scene = sceneOf(cover, contain);
    expect(
      largestBoxes(
        [scene],
        () => 'wide',
        () => ({ w: 2000, h: 500 }),
      ).get('wide'),
    ).toEqual({
      wMm: 20,
      hMm: 20,
      mode: 'cover',
    });
    const out = embedSceneImages(doc, [scene], new Map([['a', wide]]), { dpi: 300 });
    // 20 mm cover over a 500 px edge: 0.04 mm per pixel, so 945 px wide.
    expect(out.pictureOf(cover)?.width).toBe(945);
  });

  it('caps member photos apart from shared images', async () => {
    const doc = await PDFDocument.create();
    const refs = Array.from({ length: 20 }, (_, i) => `p${i}`);
    const sources = new Map(refs.map((r, i) => [r, source(`photo${i}`, 16)]));
    const scene = sceneOf(...refs.map((r) => image(r, 10, 10)));
    const refused: string[] = [];
    const out = embedSceneImages(doc, [scene], sources, {
      dpi: 150,
      photos: new Set(refs),
      onImageError: (id) => refused.push(id),
    });
    for (const i of scene.pages[0]?.items ?? []) out.pictureOf(i as SceneImage);
    expect(out.stats.decodes).toBe(20);
    expect(refused).toEqual([]);
  });

  it('counts distinct images by id, not by ref or box', async () => {
    const doc = await PDFDocument.create();
    const refs = Array.from({ length: MAX_DISTINCT_IMAGES + 3 }, (_, i) => `r${i}`);
    const sources = new Map(refs.map((r, i) => [r, source(`id${i}`, 16)]));
    // A second ref to an existing id adds nothing.
    sources.set('dup', source('id0', 16));
    const scene = sceneOf(...refs.map((r) => image(r, 10, 10)), image('dup', 30, 30));
    const refused: string[] = [];
    const out = embedSceneImages(doc, [scene], sources, {
      dpi: 150,
      onImageError: (id, reason) => refused.push(`${id}:${reason}`),
    });
    const drawn = (scene.pages.flatMap((p) => p.items) as SceneImage[]).filter((i) =>
      out.pictureOf(i),
    );
    expect(out.stats.decodes).toBe(MAX_DISTINCT_IMAGES);
    expect(drawn).toHaveLength(MAX_DISTINCT_IMAGES + 1);
    expect(refused).toEqual(['id12:limit', 'id13:limit', 'id14:limit']);
  });

  it('writes greyscale as one channel for mono output or a greyscale item', async () => {
    const doc = await PDFDocument.create();
    const colour = image('a', 20, 20);
    const grey = image('a', 20, 20, { greyscale: true });
    const mono = embedSceneImages(doc, [sceneOf(colour)], new Map([['a', source('x', 32)]]), {
      dpi: 300,
      mono: true,
    });
    const mixed = embedSceneImages(
      doc,
      [sceneOf(colour, grey)],
      new Map([['a', source('x', 32)]]),
      {
        dpi: 300,
      },
    );
    const g = dict(doc, mono.pictureOf(colour)?.ref);
    expect(g.get(PDFName.of('ColorSpace'))).toBe(PDFName.of('DeviceGray'));
    const raw = doc.context.lookup(mono.pictureOf(colour)?.ref as never) as PDFRawStream;
    expect(unzlibSync(raw.contents)).toHaveLength(32 * 32);
    expect(dict(doc, mixed.pictureOf(colour)?.ref).get(PDFName.of('ColorSpace'))).toBe(
      PDFName.of('DeviceRGB'),
    );
    expect(dict(doc, mixed.pictureOf(grey)?.ref).get(PDFName.of('ColorSpace'))).toBe(
      PDFName.of('DeviceGray'),
    );
  });

  it('fades alpha towards the named edge, on any image', async () => {
    const doc = await PDFDocument.create();
    const faded = image('a', 20, 20, { fade: 'bottom' });
    const out = embedSceneImages(doc, [sceneOf(faded)], new Map([['a', source('x', 16)]]), {
      dpi: 300,
    });
    const mask = dict(doc, out.pictureOf(faded)?.ref).get(PDFName.of('SMask'));
    const alpha = unzlibSync((doc.context.lookup(mask as never) as PDFRawStream).contents);
    expect(alpha[0]).toBeGreaterThan(250);
    expect(alpha[alpha.length - 1]).toBe(0);
  });

  it('holds print art to 4 MP and other images to 2 MP', async () => {
    const doc = await PDFDocument.create();
    const big = {
      id: 'big',
      bytes: makePng({
        width: 2000,
        height: 1500,
        type: 2,
        raw: new Uint8Array(1500 * (2000 * 3 + 1)),
      }),
    };
    const items = [image('art', 200, 150), image('logo', 200, 150)];
    const errors: string[] = [];
    const out = embedSceneImages(
      doc,
      [sceneOf(...items)],
      new Map([
        ['art', big],
        ['logo', { ...big, id: 'big2' }],
      ]),
      { dpi: 300, art: new Set(['art']), onImageError: (id) => errors.push(id) },
    );
    expect(out.pictureOf(items[0] as SceneImage)).toBeDefined();
    expect(out.pictureOf(items[1] as SceneImage)).toBeUndefined();
    expect(errors).toEqual(['big2']);
  });

  it('builds an axial shading for a gradient', async () => {
    const doc = await PDFDocument.create();
    const ref = gradientShading(doc, { from: '#000000', to: '#ffffff', angle: 0 }, 100, 50);
    const sh = doc.context.lookup(ref) as ReturnType<typeof doc.context.obj>;
    expect(String(sh)).toContain('/ShadingType 2');
  });

  it('reads a 3-digit hex colour as doubled digits', async () => {
    const doc = await PDFDocument.create();
    const ref = gradientShading(doc, { from: '#fff', to: '#f80', angle: 0 }, 100, 50);
    const text = String(doc.context.lookup(ref));
    expect(text).toContain('/C0 [ 1 1 1 ]');
    expect(text).toMatch(/\/C1 \[ 1 0\.5\d* 0 \]/);
  });
});

describe('bulk of 50', () => {
  it('decodes each distinct image once and stays inside the pixel budget', async () => {
    const sources = new Map<string, ImageSource>([
      ['art', source('art-etag', 1200)],
      ['logo', source('logo-etag', 600)],
    ]);
    const scenes = bulkScenes(50);
    const result = await embedBulk(scenes, sources, { dpi: 300, art: new Set(['art']) });
    expect(result.drawn).toBe(50 * 4);
    expect(result.decodes).toBe(2);
    // Square art covering a card is shrunk to its 300 dpi width (1008 px); the logo to 472 px.
    expect(result.pixels).toBeLessThanOrEqual(1008 * 1008 + 472 * 472);
    expect(result.pixels).toBeLessThanOrEqual(4_000_000);
  });
});
