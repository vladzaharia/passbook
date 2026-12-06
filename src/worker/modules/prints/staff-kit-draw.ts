import {
  clip,
  closePath,
  endPath,
  fill,
  lineTo,
  moveTo,
  setDashPattern,
  setFillingColor,
  setLineWidth,
  setStrokingColor,
  stroke,
} from 'pdf-lib';
import { drawBuddy } from './pdf-buddy.ts';
import { drawCodeBox } from './pdf-code.ts';
import { passbookLine } from './pdf-draw-parts.ts';
import { type Pen, PT } from './pdf-kit.ts';
import { iconArt } from './staff-kit-icons.ts';
import { drawImage, type PictureOf } from './staff-kit-image.ts';
import type { KitItem } from './staff-kit-model.ts';

type Poly = Extract<KitItem, { k: 'poly' }>;

function polyOps(pen: Pen, pts: [number, number][]) {
  return pts
    .flatMap(([x, y], i) => [(i === 0 ? moveTo : lineTo)(pen.px(x), pen.py(y))])
    .concat(closePath() as never);
}

function drawPoly(pen: Pen, p: Poly): void {
  if (p.fill)
    pen.save(() => pen.ops(...polyOps(pen, p.pts), fill()), setFillingColor(pen.color(p.fill)));
  if (p.hatch) {
    const h = p.hatch;
    const xs = p.pts.map((q) => q[0]);
    const ys = p.pts.map((q) => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    pen.save(
      () => {
        for (let d = -(y1 - y0); d <= x1 - x0; d += h.gap)
          pen.ops(
            moveTo(pen.px(x0 + d), pen.py(y1)),
            lineTo(pen.px(x0 + d + (y1 - y0)), pen.py(y0)),
            stroke(),
          );
      },
      ...polyOps(pen, p.pts),
      clip(),
      endPath(),
      setStrokingColor(pen.color(h.color)),
      setLineWidth(h.w * PT),
    );
  }
  if (p.stroke)
    pen.save(
      () => pen.ops(...polyOps(pen, p.pts), stroke()),
      setStrokingColor(pen.color(p.stroke)),
      setLineWidth((p.w ?? 0.3) * PT),
      ...(p.dash ? [setDashPattern([p.dash[0] * PT, p.dash[1] * PT], 0)] : []),
    );
}

function drawPath(pen: Pen, p: Extract<KitItem, { k: 'path' }>): void {
  pen.page.drawSvgPath(p.d, {
    x: pen.px(p.at?.x ?? 0),
    y: pen.py(p.at?.y ?? 0),
    scale: PT,
    ...(p.fill ? { color: pen.color(p.fill) } : {}),
    ...(p.stroke
      ? {
          borderColor: pen.color(p.stroke),
          borderWidth: p.w ?? 0.3,
          borderLineCap: 1,
          ...(p.dash ? { borderDashArray: [...p.dash] } : {}),
        }
      : {}),
  });
}

/** Replays a page's items on its pen. */
export function drawItems(pen: Pen, items: readonly KitItem[], pictures?: PictureOf): void {
  for (const it of items) {
    if (it.k === 'rect') {
      if (it.fill) pen.fillBox(it.box, it.fill, it.r ?? 0);
      if (it.stroke) pen.strokeBox(it.box, it.stroke, it.w ?? 0.3, it.r ?? 0, it.dash);
    } else if (it.k === 'text') pen.text(it.text, it.x, it.y, it.st, it.align, it.boxW);
    else if (it.k === 'line') pen.line(it.x1, it.y1, it.x2, it.y2, it.color, it.w, it.dash);
    else if (it.k === 'poly') drawPoly(pen, it);
    else if (it.k === 'path') drawPath(pen, it);
    else if (it.k === 'icon') {
      const art = iconArt(it.name);
      const scale = (it.size * PT) / art.box;
      for (const sh of art.shapes)
        pen.page.drawSvgPath(sh.d, {
          x: pen.px(it.x),
          y: pen.py(it.y),
          scale,
          ...(sh.fill ? { color: pen.color(it.color) } : {}),
          borderColor: pen.color(it.color),
          borderWidth: (it.w * PT) / scale,
          borderLineCap: 1,
        });
    } else if (it.k === 'code') drawCodeBox(pen, it.drawing, it.box);
    else if (it.k === 'image') drawImage(pen, it, pictures);
    else if (it.k === 'buddy') drawBuddy(pen, it.box, it.pose, pen.mono);
    else if (it.k === 'credit')
      passbookLine(pen, it.mark, it.right, it.baseline, it.size, it.color);
  }
}
