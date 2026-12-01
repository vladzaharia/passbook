import {
  type PDFFont,
  setCharacterSpacing,
  setLineWidth,
  setStrokingColor,
  setTextRenderingMode,
  TextRenderingMode,
} from 'pdf-lib';
import type { SceneFace, SceneText } from '../../../passkit/print/scene.ts';
import { drawable, type PdfFonts } from './pdf-fonts.ts';
import { type Pen, PT } from './pdf-kit.ts';

/** The embedded font behind a scene face; a Noto face is the alt of the matching Rubik face. */
export function fontOf(fonts: PdfFonts, face: SceneFace): PDFFont | undefined {
  switch (face) {
    case 'Rubik-Regular':
      return fonts.regular.font;
    case 'Rubik-Medium':
      return fonts.medium.font;
    case 'Rubik-SemiBold':
      return fonts.semibold.font;
    case 'Rubik-Bold':
      return fonts.bold.font;
    case 'JetBrainsMono-Bold':
      return fonts.mono.font;
    case 'NotoSans-Regular':
      return fonts.regular.alt?.font;
    case 'NotoSans-Bold':
      return fonts.bold.alt?.font;
  }
}

/** Draws one laid-out line: each run in its own font, advanced by its width plus letter spacing. */
export function drawSceneText(pen: Pen, item: SceneText): void {
  const ls = item.letterSpacing * PT;
  pen.save(
    () => {
      let at = item.x;
      for (const run of item.runs) {
        const font = fontOf(pen.fonts, run.face);
        if (!font) throw new Error(`Scene face ${run.face} needs the Noto Sans fallback.`);
        const text = drawable(
          { font, has: new Set(font.getCharacterSet()), ascent: 0, descent: 0 },
          run.text,
          pen.state,
        );
        if (!text) continue;
        pen.page.drawText(text, {
          x: pen.px(at),
          y: pen.py(item.baseline),
          size: item.size * PT,
          font,
          color: pen.color(item.color),
        });
        at +=
          font.widthOfTextAtSize(text, item.size * PT) / PT + item.letterSpacing * [...text].length;
      }
    },
    ...(ls ? [setCharacterSpacing(ls)] : []),
    ...(item.outline
      ? [
          setTextRenderingMode(TextRenderingMode.Outline),
          setLineWidth(item.outline.width * PT),
          setStrokingColor(pen.color(item.outline.color)),
        ]
      : []),
  );
}
