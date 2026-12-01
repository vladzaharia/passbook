/** Test support: reads back where a PDF draws its text, in mm from the page's top-left corner. */
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFNumber } from 'pdf-lib';
import { PT } from './pdf-pen.ts';
import { readPdf } from './pdf-read.ts';

export interface TextPos {
  text: string;
  /** Left end of the baseline. */
  x: number;
  baseline: number;
  /** Advance width, letter spacing included. */
  width: number;
  /** Font size. */
  size: number;
  /** The font's resource name on the page, so runs of one font can be told apart. */
  font: string;
}

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
/** `a` applied first, then `b` (PDF's row-vector convention). */
const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];

/** glyph id to advance in 1/1000 em, from a Type 0 font's /W array. */
function widthsOf(doc: PDFDocument, font: PDFDict): Map<number, number> {
  const out = new Map<number, number>();
  const kids = font.lookup(PDFName.of('DescendantFonts'), PDFArray);
  const cid = kids.lookup(0, PDFDict);
  const w = cid.lookup(PDFName.of('W'));
  if (!(w instanceof PDFArray)) return out;
  const items = w.asArray().map((o) => doc.context.lookup(o));
  for (let i = 0; i < items.length; ) {
    const first = (items[i] as PDFNumber).asNumber();
    const next = items[i + 1];
    if (next instanceof PDFArray) {
      for (const [k, n] of next.asArray().entries())
        out.set(first + k, (doc.context.lookup(n) as PDFNumber).asNumber());
      i += 2;
    } else {
      const last = (next as PDFNumber).asNumber();
      const width = (items[i + 2] as PDFNumber).asNumber();
      for (let g = first; g <= last; g++) out.set(g, width);
      i += 3;
    }
  }
  return out;
}

/** Every text-showing operator of a page with its origin and width, in drawing order. */
export async function readTextPositions(bytes: Uint8Array): Promise<TextPos[][]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = await readPdf(bytes);
  return doc.getPages().map((page, index) => {
    const fonts = page.node.Resources()?.lookupMaybe(PDFName.of('Font'), PDFDict);
    const widths = new Map<string, Map<number, number>>();
    for (const [name, ref] of fonts?.entries() ?? [])
      widths.set(name.asString().slice(1), widthsOf(doc, doc.context.lookup(ref, PDFDict)));
    const heightMm = page.getHeight() / PT;
    const texts = [...(pages[index]?.lines ?? [])];
    const out: TextPos[] = [];
    const stack: Matrix[] = [];
    let ctm = IDENTITY;
    let line = IDENTITY;
    let font = '';
    let size = 0;
    let spacing = 0;
    const num = '(-?[\\d.]+)';
    const token = new RegExp(
      [
        '\\b(q)\\b|\\b(Q)\\b',
        `${num} ${num} ${num} ${num} ${num} ${num} (cm|Tm)\\b`,
        `${num} ${num} (Td)\\b`,
        '/(\\S+) ([\\d.]+) Tf',
        `${num} Tc\\b`,
        '<([0-9a-fA-F]+)>\\s*Tj',
      ].join('|'),
      'g',
    );
    for (const m of (pages[index]?.content ?? '').matchAll(token)) {
      if (m[1]) stack.push(ctm);
      else if (m[2]) ctm = stack.pop() ?? IDENTITY;
      else if (m[9]) {
        const mat = m.slice(3, 9).map(Number) as Matrix;
        if (m[9] === 'cm') ctm = mul(mat, ctm);
        else line = mat;
      } else if (m[12] === 'Td') line = mul([1, 0, 0, 1, Number(m[10]), Number(m[11])], line);
      else if (m[13]) [font, size] = [m[13], Number(m[14])];
      else if (m[15]) spacing = Number(m[15]);
      else if (m[16]) {
        const glyphs = (m[16].match(/.{4}/g) ?? []).map((g) => Number.parseInt(g, 16));
        const table = widths.get(font);
        const advance =
          glyphs.reduce((w, g) => w + ((table?.get(g) ?? 0) / 1000) * size, 0) +
          spacing * glyphs.length;
        const [, , , , x, y] = mul(line, ctm);
        out.push({
          text: texts.shift() ?? '',
          x: x / PT,
          baseline: heightMm - y / PT,
          width: advance / PT,
          size: size / PT,
          font,
        });
      }
    }
    return out;
  });
}
