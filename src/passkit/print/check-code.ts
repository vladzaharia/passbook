/** Door code and secondary code rules (01 2.7, 4.3; 02 1.4). */
import { centred, gap, inset, inside, overlaps, type Rect } from './box.ts';
import {
  at,
  C128_DOTS,
  C128_MIN_H_MM,
  C128_MODULES,
  C128_QUIET,
  DOT_MM,
  doorDots,
  PAPER_SYMBOL_MM,
  type PlacedFace,
  type PrintIssue,
  QR_MODULES,
  QR_QUIET,
  SAFE_MARGIN_MM,
  TYPED_PT,
} from './check-types.ts';
import { above, type Placed } from './frames.ts';
import { typedNeed } from './layout-code.ts';
import type { SlotOf } from './schema-slots.ts';

export interface DoorCode {
  symbology: 'qr' | 'code128';
  /** The symbol's side (QR) or width (Code 128), without the quiet zone. */
  symbolMm: number;
  tile: Rect;
}

/** What may sit under a code tile: a plain fill, or a tiled or bleeding motif behind everything. */
const underOk = (p: Placed): boolean =>
  p.slot.type === 'fill' || (p.slot.type === 'motif' && Boolean(p.slot.repeat || p.slot.bleed));

/** Sizes and places one door code; returns its tile for the secondary-code rules. */
export function checkDoorCode(face: PlacedFace, code: Placed, issues: PrintIssue[]): DoorCode {
  const slot = code.slot as SlotOf<'code'>;
  const where = at(face, slot.id);
  const add = (c: string, detail: string) => issues.push({ code: c, at: where, detail });
  let symbolMm: number;
  let tile: Rect;
  if (slot.symbology === 'qr') {
    const floor = doorDots(face.stock, face.ref.twoSided);
    let dots = slot.dots ?? floor;
    if (dots < floor) add('PRINT_CODE_SIZE', `${dots} dots per module, floor ${floor}`);
    if (face.stock !== 'card' && slot.dots === undefined)
      while (QR_MODULES * dots * DOT_MM < PAPER_SYMBOL_MM) dots++;
    symbolMm = QR_MODULES * dots * DOT_MM;
    if (face.stock !== 'card' && symbolMm < PAPER_SYMBOL_MM)
      add('PRINT_CODE_SIZE', `symbol ${symbolMm.toFixed(1)} mm, paper floor ${PAPER_SYMBOL_MM} mm`);
    const side = (QR_MODULES + 2 * QR_QUIET) * dots * DOT_MM;
    if (side > code.rect.w + 1e-6 || side > code.rect.h + 1e-6)
      add('PRINT_CODE_FIT', `tile ${side.toFixed(1)} mm does not fit the box`);
    tile = centred(code.rect, side, side);
  } else {
    if (face.stock === 'card') add('PRINT_CODE_SYMBOLOGY', 'Code 128 on card stock');
    const dots = slot.dots ?? C128_DOTS;
    if (dots < C128_DOTS) add('PRINT_CODE_SIZE', `${dots} dots per narrow bar, floor ${C128_DOTS}`);
    symbolMm = C128_MODULES * dots * DOT_MM;
    const width = (C128_MODULES + 2 * C128_QUIET) * dots * DOT_MM;
    if (code.rect.h < C128_MIN_H_MM)
      add('PRINT_CODE_SIZE', `bars ${code.rect.h} mm tall, floor ${C128_MIN_H_MM}`);
    if (width > code.rect.w + 1e-6)
      add('PRINT_CODE_FIT', `tile ${width.toFixed(1)} mm does not fit the box`);
    tile = centred(code.rect, width, code.rect.h);
  }
  if (!inside(tile, inset(face.page, SAFE_MARGIN_MM[face.stock])))
    add('PRINT_CODE_MARGIN', 'the tile leaves the safe margin');
  for (const p of face.placed) {
    if (p === code || !overlaps(p.rect, tile)) continue;
    if (above(p, code)) add('PRINT_CODE_OVERLAP', `${p.slot.id} draws over the code`);
    else if (!underOk(p)) add('PRINT_CODE_UNDER', `${p.slot.id} sits under the code`);
  }
  return { symbology: slot.symbology, symbolMm, tile };
}

/** A secondary `barcode`: placement, size, distance from the door tile and symbology class. */
export function checkSecondCode(
  face: PlacedFace,
  p: Placed,
  door: { code: DoorCode; sameFace: boolean } | undefined,
  issues: PrintIssue[],
): void {
  const slot = p.slot as SlotOf<'barcode'>;
  const add = (c: string, detail: string) =>
    issues.push({ code: c, at: at(face, slot.id), detail });
  if (face.ref.face === 'solo') add('PRINT_SECOND_PLACE', 'a secondary code on a solo face');
  if (face.stock === 'strip') add('PRINT_SECOND_PLACE', 'a secondary code on a strip');
  if (slot.symbology === 'code128' && face.stock === 'card')
    add('PRINT_CODE_SYMBOLOGY', 'Code 128 on card stock');
  const side =
    slot.symbology === 'qr' ? Math.min(p.rect.w, p.rect.h) : Math.max(p.rect.w, p.rect.h);
  if (slot.symbology === 'qr') {
    const floor = face.stock === 'card' ? 12 : 14;
    if (side < floor) add('PRINT_SECOND_SIZE', `QR ${side} mm, floor ${floor} mm`);
  }
  if (door && side > 0.6 * door.code.symbolMm + 1e-6)
    add('PRINT_SECOND_SIZE', `${slot.symbology} ${side} mm is over 60 % of the door symbol`);
  if (!door?.sameFace) return;
  if (gap(p.rect, door.code.tile) < 8 - 1e-6)
    add('PRINT_SECOND_GAP', 'under 8 mm from the door tile');
  if (slot.symbology === door.code.symbology && slot.symbology !== 'qr')
    add('PRINT_SECOND_CLASH', `a second ${slot.symbology} beside the door code`);
}

/** The typed box holds the label and the QuadCode, side by side or stacked, at the stock's floor; the code never sets smaller. */
export function checkTyped(face: PlacedFace, p: Placed, issues: PrintIssue[]): void {
  const slot = p.slot as SlotOf<'typed'>;
  const add = (detail: string) =>
    issues.push({ code: 'PRINT_TYPED', at: at(face, slot.id), detail });
  const floor = TYPED_PT[face.stock];
  if (slot.size < floor) add(`${slot.size} pt, floor ${floor} pt`);
  const wide = typedNeed(face.stock, 2);
  const narrow = typedNeed(face.stock, 1);
  const fits = (n: { w: number; h: number }) => p.rect.w >= n.w - 1e-6 && p.rect.h >= n.h - 1e-6;
  if (fits(wide) || fits(narrow)) return;
  if (p.rect.w < wide.w - 1e-6 && p.rect.w < narrow.w - 1e-6)
    add(`${p.rect.w} mm wide, one group at ${floor} pt needs ${narrow.w.toFixed(1)} mm`);
  else if (p.rect.w >= wide.w - 1e-6)
    add(`${p.rect.h} mm tall, one row at ${floor} pt needs ${wide.h.toFixed(1)} mm`);
  else add(`${p.rect.h} mm tall, two rows at ${floor} pt need ${narrow.h.toFixed(1)} mm`);
}
