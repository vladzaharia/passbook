import {
  clip,
  colorToComponents,
  endPath,
  PDFDict,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
} from 'pdf-lib';
import type { SceneGradient, ScenePath, SceneRect } from '../../../passkit/print/scene.ts';
import type { Pen } from './pdf-kit.ts';
import { PT } from './pdf-kit.ts';

const rgb3 = (pen: Pen, hex: string): number[] => {
  const c = colorToComponents(pen.color(hex));
  return c.length === 1 ? [c[0] ?? 0, c[0] ?? 0, c[0] ?? 0] : c;
};

/** Paints an axial shading over the box, clipped to it; the axis follows the CSS-style angle (0 is top to bottom). */
function gradient(pen: Pen, b: SceneRect, g: SceneGradient): void {
  const ctx = pen.page.doc.context;
  const rad = (g.angle * Math.PI) / 180;
  const [dx, dy] = [Math.sin(rad), Math.cos(rad)];
  const half = (Math.abs(b.w * dx) + Math.abs(b.h * dy)) / 2;
  const [cx, cy] = [b.x + b.w / 2, b.y + b.h / 2];
  const shading = ctx.obj({
    ShadingType: 2,
    ColorSpace: 'DeviceRGB',
    Coords: [
      pen.px(cx - dx * half),
      pen.py(cy - dy * half),
      pen.px(cx + dx * half),
      pen.py(cy + dy * half),
    ],
    Function: {
      FunctionType: 2,
      Domain: [0, 1],
      C0: rgb3(pen, g.from),
      C1: rgb3(pen, g.to),
      N: 1,
    },
    Extend: [true, true],
  });
  const resources = pen.page.node.normalizedEntries().Resources;
  const key = PDFName.of('Shading');
  const table = resources.lookupMaybe(key, PDFDict) ?? ctx.obj({});
  resources.set(key, table);
  const name = PDFName.of(`Gr${table.keys().length}`);
  table.set(name, ctx.register(shading));
  pen.save(
    () => pen.ops(PDFOperator.of(PDFOperatorNames.ShadingFill, [name])),
    ...pen.rpath(b, (b.radius ?? 0) as number),
    clip(),
    endPath(),
  );
}

export function drawSceneRect(pen: Pen, item: SceneRect): void {
  if (typeof item.fill === 'string') pen.fillBox(item, item.fill, item.radius ?? 0);
  else gradient(pen, item, item.fill);
}

/** A path in the item's frame, in mm; y grows downward as in SVG. */
export function drawScenePath(pen: Pen, item: ScenePath): void {
  if (!item.fill && !item.stroke) return;
  pen.page.drawSvgPath(item.d, {
    x: pen.px(item.x),
    y: pen.py(item.y),
    scale: PT,
    ...(item.fill ? { color: pen.color(item.fill) } : {}),
    ...(item.stroke
      ? { borderColor: pen.color(item.stroke), borderWidth: (item.strokeWidth ?? 0.2) * PT }
      : {}),
  });
}
