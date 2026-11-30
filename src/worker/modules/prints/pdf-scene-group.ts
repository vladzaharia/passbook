import { concatTransformationMatrix as cm, drawObject, type PDFDocument } from 'pdf-lib';
import type { SceneGroup, SceneItem } from '../../../passkit/print/scene.ts';
import { Pen, PT } from './pdf-kit.ts';

/** pdf-lib keeps `getContentStream` private; the form needs the operators the pen wrote. */
interface ContentPage {
  getContentStream(): { getUnencodedContents(): Uint8Array };
}

export type DrawItems = (pen: Pen, items: SceneItem[]) => void;

/** The content of a repeating group as one form XObject, drawn on a scratch page that is dropped again. */
function formOf(pen: Pen, doc: PDFDocument, group: SceneGroup, draw: DrawItems) {
  const scratch = doc.addPage([pen.page.getWidth(), pen.page.getHeight()]);
  const inner = new Pen(scratch, pen.fonts, pen.mono, pen.state, pen.h);
  inner.ops(cm(1, 0, 0, 1, 0, -pen.h * PT));
  draw(inner, group.items);
  const ctx = doc.context;
  const form = ctx.stream(
    (scratch as unknown as ContentPage).getContentStream().getUnencodedContents(),
    {
      Type: 'XObject',
      Subtype: 'Form',
      // the content sits below the group origin (y grows down), so the box spans both sides of it
      BBox: [-scratch.getWidth(), -scratch.getHeight(), scratch.getWidth(), scratch.getHeight()],
      Resources: scratch.node.Resources() ?? ctx.obj({}),
    },
  );
  doc.removePage(doc.getPageCount() - 1);
  return ctx.register(form);
}

/**
 * Translates to the group's origin and rotates clockwise about it, then draws the items in the
 * group's own millimetre frame. A `repeat` draws one form XObject n times.
 */
export function drawSceneGroup(pen: Pen, doc: PDFDocument, group: SceneGroup, draw: DrawItems) {
  const rad = (-(group.rotate ?? 0) * Math.PI) / 180;
  const [c, s] = [Math.cos(rad), Math.sin(rad)];
  const frame = [cm(1, 0, 0, 1, pen.px(group.x), pen.py(group.y)), cm(c, s, -s, c, 0, 0)];
  if (!group.repeat) {
    pen.save(() => draw(pen, group.items), ...frame, cm(1, 0, 0, 1, 0, -pen.h * PT));
    return;
  }
  const name = pen.page.node.newXObject('Rep', formOf(pen, doc, group, draw));
  const { n, dx, dy } = group.repeat;
  pen.save(
    () => {
      for (let i = 0; i < n; i++)
        pen.save(() => pen.ops(drawObject(name)), cm(1, 0, 0, 1, i * dx * PT, -i * dy * PT));
    },
    ...frame,
  );
}
