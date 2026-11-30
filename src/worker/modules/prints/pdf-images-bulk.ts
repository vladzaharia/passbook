/** A bulk of scenes sharing a few images: the workload the decode budget is measured on. */
import { PDFDocument } from 'pdf-lib';
import type { Scene, SceneImage } from '../../../passkit/print/scene.ts';
import { embedSceneImages, type SceneImageStats } from './pdf-images-scene.ts';
import type { ImageSource } from './pdf-images-types.ts';

/** One scene per pass: the template's art full-bleed, its logo twice at two sizes. */
export function bulkScenes(count: number): Scene[] {
  const at = (ref: string, w: number, h: number): SceneImage => ({
    type: 'image',
    ref,
    x: 0,
    y: 0,
    w,
    h,
    fit: ref === 'art' ? 'cover' : 'contain',
  });
  return Array.from({ length: count }, () => ({
    pages: [
      {
        wMm: 85.6,
        hMm: 54,
        face: 'front' as const,
        items: [at('art', 85.6, 54), at('logo', 24, 20), at('logo', 12, 10)],
      },
      { wMm: 85.6, hMm: 54, face: 'back' as const, items: [at('logo', 40, 30)] },
    ],
    lossy: false,
  }));
}

/** Embeds every image of the bulk the way the PDF pen will, and reports the work done. */
export async function embedBulk(
  scenes: readonly Scene[],
  sources: ReadonlyMap<string, ImageSource>,
  options: { dpi: number; art?: ReadonlySet<string>; mono?: boolean },
): Promise<SceneImageStats & { drawn: number }> {
  const doc = await PDFDocument.create();
  const images = embedSceneImages(doc, scenes, sources, options);
  let drawn = 0;
  for (const scene of scenes)
    for (const page of scene.pages)
      for (const item of page.items) if (item.type === 'image' && images.pictureOf(item)) drawn++;
  return { ...images.stats, drawn };
}
