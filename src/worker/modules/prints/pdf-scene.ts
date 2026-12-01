import {
  concatTransformationMatrix,
  PDFDocument,
  popGraphicsState,
  pushGraphicsState,
} from 'pdf-lib';
import type { Scene, SceneImage, SceneItem, ScenePage } from '../../../passkit/print/scene.ts';
import type { PrintFace, PrintTurn } from '../../../shared/contracts/prints.ts';
import { type AssetSource, embedFonts } from './pdf-fonts.ts';
import { Pen, PT } from './pdf-kit.ts';
import type { PdfPicture } from './pdf-png.ts';
import { drawSceneCode, type SceneDrawing } from './pdf-scene-code.ts';
import { drawSceneGroup } from './pdf-scene-group.ts';
import { drawSceneImage } from './pdf-scene-image.ts';
import { drawScenePath, drawSceneRect } from './pdf-scene-shapes.ts';
import { drawSceneText } from './pdf-scene-text.ts';

export interface SceneRenderOptions {
  assets: AssetSource;
  /** Embedded pictures by the scene's `ref`. */
  images?: Record<string, PdfPicture>;
  /** Embeds pictures into the document being drawn (per item: fades, greyscale); wins over `images`. */
  pictures?: (doc: PDFDocument) => (item: SceneImage) => PdfPicture | undefined;
  /** Card sizes: the faces to draw. A `solo` page counts as the front. Default `all`. */
  face?: PrintFace;
  /** 180 turns every back page half a turn about the page centre. */
  turn?: PrintTurn;
  mono?: boolean;
  onLossy?: () => void;
  onMissingImage?: (ref: string) => void;
}

const usesNoto = (items: SceneItem[]): boolean =>
  items.some((i) =>
    i.type === 'text'
      ? i.runs.some((r) => r.face.startsWith('NotoSans'))
      : i.type === 'group' || i.type === 'clip'
        ? usesNoto(i.items)
        : false,
  );

/** The pages a face asks for: `front` is the front or the solo frame. */
export function pagesFor<D>(scene: Scene<D>, face: PrintFace): ScenePage<D>[] {
  if (face === 'all') return scene.pages;
  return scene.pages.filter((p) => (face === 'front' ? p.face !== 'back' : p.face === 'back'));
}

/** Draws a scene with the pdf-lib pen: one PDF page per scene page, sized in mm. */
export async function renderScene(
  scene: Scene<SceneDrawing>,
  options: SceneRenderOptions,
): Promise<Uint8Array> {
  const pages = pagesFor(scene, options.face ?? 'all');
  if (pages.length === 0) throw new Error(`The scene has no ${options.face} page.`);
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonts = await embedFonts(
    doc,
    options.assets,
    pages.some((p) => usesNoto(p.items)),
  );
  const state = { lossy: scene.lossy };
  const pictureOf = options.pictures?.(doc);
  for (const p of pages) {
    const page = doc.addPage([p.wMm * PT, p.hMm * PT]);
    const pen = new Pen(page, fonts, options.mono ?? false, state, p.hMm);
    const turned = p.face === 'back' && options.turn === 180;
    if (turned)
      pen.ops(
        pushGraphicsState(),
        concatTransformationMatrix(-1, 0, 0, -1, p.wMm * PT, p.hMm * PT),
      );
    const draw = (at: Pen, items: SceneItem<SceneDrawing>[]): void => {
      for (const item of items) drawItem(at, item);
    };
    const drawItem = (at: Pen, item: SceneItem<SceneDrawing>): void => {
      if (item.type === 'rect') drawSceneRect(at, item);
      else if (item.type === 'path') drawScenePath(at, item);
      else if (item.type === 'text') drawSceneText(at, item);
      else if (item.type === 'code') drawSceneCode(at, item);
      else if (item.type === 'line')
        at.line(item.x1, item.y1, item.x2, item.y2, item.color, item.width, item.dash);
      else if (item.type === 'clip')
        at.clipped(item, () => draw(at, item.items as SceneItem<SceneDrawing>[]), item.radius ?? 0);
      else if (item.type === 'group')
        drawSceneGroup(at, doc, item, (inner, items) =>
          draw(inner, items as SceneItem<SceneDrawing>[]),
        );
      else {
        const picture = pictureOf?.(item) ?? options.images?.[item.ref];
        if (picture) drawSceneImage(at, item, picture);
        else options.onMissingImage?.(item.ref);
      }
    };
    draw(pen, p.items);
    if (turned) pen.ops(popGraphicsState());
  }
  if (state.lossy) options.onLossy?.();
  return doc.save();
}
