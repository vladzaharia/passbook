import {
  beginMarkedContent,
  closePath,
  endMarkedContent,
  lineTo,
  moveTo,
  PDFDocument,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  popGraphicsState,
  pushGraphicsState,
  setFillingGrayscaleColor,
} from 'pdf-lib';
import { drawPaperCode } from '../../../shared/paper-drawing.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { type AssetSource, embedFonts } from '../prints/pdf-fonts.ts';
import { Pen, PT, type TextStyle } from '../prints/pdf-kit.ts';
import {
  type CalibrationSize,
  calibrationLayout,
  DOT_MM,
  EDGE_TICK_MM,
  PAGE_MM,
  QR_MODULES,
  QR_TEXT,
  type QrSlot,
  SAFE_MM,
  safeMarks,
} from './calibration-layout.ts';

/** The marked-content tag around each symbol, so a test can find them. */
export const CAL_QR_TAG = 'PBCalQR';

const NUMBER_PAIR = /(-?[\d.]+)[ ,](-?[\d.]+)/g;
const BLACK = '#000000';
const LABEL: TextStyle = { size: 1.8, font: 'medium', color: BLACK };

/** The symbol's filled shapes with every vertex on a whole module, and every module a whole number of dots. */
function qrShapes(pen: Pen, slot: QrSlot): PDFOperator[] {
  const drawing = drawPaperCode(toSvg, 'qr', QR_TEXT);
  if (!drawing || drawing.modules !== QR_MODULES)
    throw new Error('The calibration symbol is not 25 modules.');
  const unit = drawing.symbol / drawing.modules;
  const at = (u: number, v: number): [number, number] => [
    pen.px((slot.x + Math.round(u / unit) * slot.dots) * DOT_MM),
    pen.py((slot.y + Math.round(v / unit) * slot.dots) * DOT_MM),
  ];
  const shapes: PDFOperator[] = [];
  for (const path of drawing.paths) {
    for (const part of path.d.split('Z')) {
      const points = [...part.matchAll(NUMBER_PAIR)].map((m) => at(Number(m[1]), Number(m[2])));
      const [first, ...rest] = points;
      if (!first || rest.length < 2) continue;
      shapes.push(moveTo(...first), ...rest.map((p) => lineTo(...p)), closePath());
    }
    shapes.push(
      PDFOperator.of(path.fillRule ? PDFOperatorNames.FillEvenOdd : PDFOperatorNames.FillNonZero),
    );
  }
  return shapes;
}

function drawQr(pen: Pen, slot: QrSlot): void {
  const side = QR_MODULES * slot.dots * DOT_MM;
  pen.ops(
    beginMarkedContent(CAL_QR_TAG),
    pushGraphicsState(),
    setFillingGrayscaleColor(0),
    ...qrShapes(pen, slot),
    popGraphicsState(),
    endMarkedContent(),
  );
  pen.text(`${slot.dots} dots`, slot.x * DOT_MM, slot.labelY, LABEL, 'left', side);
}

/** The card's calibration page: guides, symbols on the dot grid, and the two blacks. */
function drawPage(pen: Pen, size: CalibrationSize): void {
  const layout = calibrationLayout(size);
  const { w, h } = layout.page;
  pen.fillBox({ x: 0, y: 0, w, h }, '#FFFFFF');
  // Ticks on the outer 1 mm, every 5 mm along each edge.
  for (let x = 5; x < w; x += 5) {
    pen.line(x, 0, x, EDGE_TICK_MM, BLACK, 0.15);
    pen.line(x, h, x, h - EDGE_TICK_MM, BLACK, 0.15);
  }
  for (let y = 5; y < h; y += 5) {
    pen.line(0, y, EDGE_TICK_MM, y, BLACK, 0.15);
    pen.line(w, y, w - EDGE_TICK_MM, y, BLACK, 0.15);
  }
  for (const [x1, y1, x2, y2] of safeMarks(layout.page)) pen.line(x1, y1, x2, y2, BLACK, 0.15);
  // Inset by half the stroke so the dashes at the hanging edge stay on the page.
  const { punch } = layout;
  pen.strokeBox({ ...punch, y: punch.y + 0.1, h: punch.h - 0.1 }, BLACK, 0.15, 0, [1, 0.7]);
  pen.text('Lanyard', layout.punch.x + 1, layout.punch.y + SAFE_MM + 0.8, LABEL);
  for (const slot of layout.qr) drawQr(pen, slot);
  pen.fillBox(layout.black, '#000000');
  pen.fillBox(layout.dark, '#141414');
  const inside = (b: { x: number; y: number }, text: string) =>
    pen.text(text, b.x + 1, b.y + 1, { ...LABEL, color: '#FFFFFF' });
  inside(layout.black, '#000000');
  inside(layout.dark, '#141414');
  pen.text(
    `CR80 ${size === 'cr80' ? 'landscape' : 'portrait'}, 100%`,
    layout.title.x,
    layout.title.y,
    LABEL,
  );
}

/** A one-page PDF at the card's size, drawn with the print pen: nothing else needs the template engine. */
export async function calibrationPdf(
  assets: AssetSource,
  size: CalibrationSize,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonts = await embedFonts(doc, assets);
  const { w, h } = PAGE_MM[size];
  const page = doc.addPage([w * PT, h * PT]);
  drawPage(new Pen(page, fonts, false, { lossy: false }, h), size);
  doc.catalog.set(
    PDFName.of('ViewerPreferences'),
    doc.context.obj({ PrintScaling: 'None', PickTrayByPDFSize: true, Duplex: 'Simplex' }),
  );
  return doc.save();
}
