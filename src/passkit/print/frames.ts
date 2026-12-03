/** Which frame draws a face at a size, and where its slots (parts expanded) land in mm. */
import { PAPER_SPECS, type PaperSize } from '../template/paper-sizes.ts';
import { boxRect, type Rect } from './box.ts';
import type { Face, Frame, PrintDesign, PrintPart } from './schema.ts';
import { FORMAT_SIZES, FORMATS, formatOf, isCard, type PrintFormat } from './schema-base.ts';
import type { Slot } from './schema-slots.ts';
import { drawsIn } from './slot-rules.ts';

export interface FaceRef {
  format: PrintFormat;
  size: PaperSize;
  face: Face;
  frame: Frame;
  /** Card `front` and `back` print together; a card `solo` and every paper face stand alone. */
  twoSided: boolean;
}

/** The frame for one face at one size: a paper size override wins over the format's front. */
export function frameFor(
  design: PrintDesign,
  size: PaperSize,
  face: Face = 'front',
): Frame | undefined {
  const spec = design.formats[formatOf(size)];
  if (!spec) return undefined;
  if (face === 'front') return spec.sizes?.[size] ?? spec.front;
  return spec[face];
}

/** Whether the design can print at the size at all (any face). */
export const hasFrame = (design: PrintDesign, size: PaperSize): boolean =>
  frameFor(design, size, 'front') !== undefined || frameFor(design, size, 'solo') !== undefined;

/** Every face the design draws, at every size of its formats. */
export function facesOf(design: PrintDesign): FaceRef[] {
  const out: FaceRef[] = [];
  for (const format of FORMATS) {
    if (!design.formats[format]) continue;
    for (const size of FORMAT_SIZES[format]) {
      const faces: Face[] = isCard(format) ? ['front', 'back', 'solo'] : ['front'];
      for (const face of faces) {
        const frame = frameFor(design, size, face);
        if (frame)
          out.push({ format, size, face, frame, twoSided: isCard(format) && face !== 'solo' });
      }
    }
  }
  return out;
}

export const pageRect = (size: PaperSize): Rect => ({
  x: 0,
  y: 0,
  w: PAPER_SPECS[size].widthMm,
  h: PAPER_SPECS[size].heightMm,
});

/**
 * The page a frame is written on. Frames are portrait pages, so a Ledger frame is a Tabloid frame
 * that the sheet turns a quarter; layout and `checkDesign` both place it on the Tabloid page.
 */
export const layoutPage = (size: PaperSize): Rect => pageRect(size === 'ledger' ? 'tabloid' : size);

export interface Placed {
  slot: Slot;
  rect: Rect;
  /** Effective draw order: `z`, then list order (frame slots, then parts). */
  z: number;
  order: number;
  part?: string;
  /** A `region` slot only: every box in page mm, in fill order; `rect` is the first. */
  boxes?: Rect[];
}

/** The frame's slots in page mm. Parts missing from `parts` are returned by id. */
export function placeSlots(
  frame: Frame,
  page: Rect,
  parts: ReadonlyMap<string, PrintPart>,
  /** Leaves out the slots that draw only in the other ink; absent keeps every slot. */
  ink?: 'colour' | 'mono',
): { placed: Placed[]; missing: string[] } {
  const placed: Placed[] = [];
  const missing: string[] = [];
  const rectsOf = (slot: Slot, within: Rect): Pick<Placed, 'rect' | 'boxes'> => {
    if (slot.type !== 'region') return { rect: boxRect(slot.box, within) };
    const boxes = slot.boxes.map((b) => boxRect(b, within));
    return { rect: boxes[0] as Rect, boxes };
  };
  for (const slot of frame.slots ?? [])
    placed.push({ slot, ...rectsOf(slot, page), z: slot.z ?? 0, order: placed.length });
  for (const use of frame.parts ?? []) {
    const part = parts.get(use.part);
    if (!part) {
      missing.push(use.part);
      continue;
    }
    const area = boxRect(use.box, page);
    for (const slot of part.slots)
      placed.push({
        slot,
        ...rectsOf(slot, area),
        z: slot.z ?? use.z ?? 0,
        order: placed.length,
        part: part.id,
      });
  }
  return { placed: ink ? placed.filter((p) => drawsIn(p.slot, ink)) : placed, missing };
}

/** Whether `a` draws above `b`. */
export const above = (a: Placed, b: Placed): boolean =>
  a.z > b.z || (a.z === b.z && a.order > b.order);
