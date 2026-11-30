import { setGraphicsState } from 'pdf-lib';
import type { SceneImage } from '../../../passkit/print/scene.ts';
import { gstate, luminosityState } from './pdf-gstate.ts';
import type { Pen } from './pdf-kit.ts';
import type { PdfPicture } from './pdf-png.ts';

/** A soft mask fading from opaque at the far edge of the box to clear at the named edge. */
function fadeMask(pen: Pen, item: SceneImage) {
  const ctx = pen.page.doc.context;
  const { x, y, w, h, fade } = item;
  const edges: Record<NonNullable<SceneImage['fade']>, [number, number, number, number]> = {
    right: [x, 0, x + w, 0],
    left: [x + w, 0, x, 0],
    bottom: [0, y, 0, y + h],
    top: [0, y + h, 0, y],
  };
  const [x0, y0, x1, y1] = edges[fade ?? 'right'];
  const shading = ctx.obj({
    ShadingType: 2,
    ColorSpace: 'DeviceGray',
    Coords: [pen.px(x0), pen.py(y0), pen.px(x1), pen.py(y1)],
    Function: { FunctionType: 2, Domain: [0, 1], C0: [1], C1: [0], N: 1 },
    Extend: [true, true],
  });
  const form = ctx.register(
    ctx.stream('/Sh sh', {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: [0, 0, pen.page.getWidth(), pen.page.getHeight()],
      Group: { S: 'Transparency', CS: 'DeviceGray' },
      Resources: { Shading: { Sh: shading } },
    }),
  );
  return gstate(pen.page, { SMask: { Type: 'Mask', S: 'Luminosity', G: form } });
}

/** Draws a picture into its box: cover or contain, opacity, an edge fade, and a greyscale blend. */
export function drawSceneImage(pen: Pen, item: SceneImage, picture: PdfPicture): void {
  const box = { x: item.x, y: item.y, w: item.w, h: item.h };
  const opacity = item.opacity ?? 1;
  const draw = () => {
    if (item.fit === 'cover')
      pen.cover(picture, box, item.focal?.x ?? 0.5, item.focal?.y ?? 0.5, opacity);
    else pen.save(() => pen.contain(picture, box), ...(opacity < 1 ? [pen.alpha(opacity)] : []));
  };
  // Luminosity over white keeps only the picture's lightness.
  if (item.greyscale) pen.fillBox(box, '#FFFFFF');
  pen.save(
    draw,
    ...(item.fade ? [setGraphicsState(fadeMask(pen, item))] : []),
    ...(item.greyscale ? [setGraphicsState(luminosityState(pen.page))] : []),
  );
}
