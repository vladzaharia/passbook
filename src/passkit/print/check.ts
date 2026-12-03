/** `checkDesign`: every static rule of 01 2.7 over every face of a resolved design, at every size. */
import { checkDoorCode, checkSecondCode, checkTyped, type DoorCode } from './check-code.ts';
import { checkGround } from './check-ground.ts';
import { type CheckContext, checkKeys, checkOptionIds, checkRefs } from './check-refs.ts';
import { checkRegions } from './check-regions.ts';
import { at, type PlacedFace, type PrintIssue, stockClass } from './check-types.ts';
import { checkText, checkZones } from './check-zones.ts';
import { facesOf, pageRect, placeSlots } from './frames.ts';
import { INK, PAPER, type Palette } from './palette.ts';
import type { PrintDesign, PrintMotif, PrintPart } from './schema.ts';
import { INK_SLOTS } from './slot-rules.ts';

export type { PrintIssue } from './check-types.ts';

export interface DesignContext extends CheckContext {
  parts: ReadonlyMap<string, PrintPart>;
  /** The motifs' drawings, to measure a pattern under a code (`ground` `none`, `well`). */
  motifData?: ReadonlyMap<string, PrintMotif>;
  /** A design the registry ships: `ground` `none` is refused until `GROUND_NONE_PROVEN`. */
  registered?: boolean;
  /** The org's resolved colours: the ground rule then judges the face and pattern colours too. */
  palette?: Palette;
}

const MONO_PALETTE: Palette = { bg: PAPER, fg: INK, accent: INK, ink: INK, paper: PAPER };
const EMPTY: DesignContext = { motifs: new Set(), parts: new Map() };

/** The face that carries the door code (01 2.7). */
function isDoorFace(design: PrintDesign, face: PlacedFace): boolean {
  if (!face.ref.twoSided) return true;
  return face.ref.face === (design.formats[face.ref.format]?.codeFace ?? 'front');
}

/** Whether any slot of any face draws in one ink only. */
const hasInkSlots = (design: PrintDesign): boolean =>
  facesOf(design).some(({ frame }) => (frame.slots ?? []).some((s) => s.ink !== undefined));

/**
 * Every rule, once per ink when a slot draws in one only (so each face is judged as it prints:
 * a mono-only slot with the mono palette, a colour-only one with the colour palette); once over
 * every slot otherwise, which keeps a design without `ink` exactly as before.
 */
export function checkDesign(design: PrintDesign, ctx: DesignContext = EMPTY): PrintIssue[] {
  const issues = hasInkSlots(design)
    ? [
        ...checkInk(design),
        ...checkPass(design, ctx, 'colour'),
        ...checkPass(design, { ...ctx, palette: MONO_PALETTE }, 'mono'),
      ]
    : checkPass(design, ctx);
  const seen = new Set<string>();
  return issues.filter((i) => {
    const key = `${i.code}|${i.at}|${i.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** `ink` is for decor only: a code, a typed code or a text slot is the same in both inks. */
function checkInk(design: PrintDesign): PrintIssue[] {
  return facesOf(design).flatMap((ref) =>
    (ref.frame.slots ?? [])
      .filter((s) => s.ink !== undefined && !INK_SLOTS.has(s.type))
      .map((s) => ({
        code: 'PRINT_SLOT_INK',
        at: `${design.id}/${ref.format}/${ref.size}/${ref.face}/${s.id}`,
        detail: `a ${s.type} slot cannot draw in one ink only`,
      })),
  );
}

function checkPass(design: PrintDesign, ctx: DesignContext, ink?: 'colour' | 'mono'): PrintIssue[] {
  const issues: PrintIssue[] = [];
  checkKeys(design, design.id, issues);
  checkOptionIds(design, issues);
  const refs = facesOf(design);
  if (refs.length === 0) issues.push({ code: 'PRINT_FORMAT', at: design.id, detail: 'no format' });
  const faces: PlacedFace[] = refs.map((ref) => {
    const page = pageRect(ref.size);
    const { placed, missing } = placeSlots(ref.frame, page, ctx.parts, ink);
    const face = { design, ref, page, placed, stock: stockClass(ref.format) };
    for (const part of missing)
      issues.push({ code: 'PRINT_PART', at: at(face), detail: `unknown part ${part}` });
    return face;
  });
  const doors = new Map<string, DoorCode>();
  const doorOf = new Map<PlacedFace, DoorCode>();
  const groups = new Map<string, PlacedFace>();
  for (const face of faces) {
    const key = `${face.ref.size}/${face.ref.twoSided}`;
    if (!groups.has(key)) groups.set(key, face);
  }
  for (const face of faces) {
    if (isDoorFace(design, face)) groups.delete(`${face.ref.size}/${face.ref.twoSided}`);
  }
  for (const face of groups.values())
    issues.push({
      code: 'PRINT_CODE_COUNT',
      at: at(face),
      detail: 'no door face, need 1 door code',
    });
  for (const face of faces)
    for (const p of face.placed)
      if ((p.slot.type === 'code' || p.slot.type === 'typed') && p.slot.when)
        issues.push({
          code: 'PRINT_CODE_WHEN',
          at: at(face, p.slot.id),
          detail: `a ${p.slot.type} slot that an option can hide`,
        });
  for (const face of faces) {
    const codes = face.placed.filter((p) => p.slot.type === 'code');
    if (!isDoorFace(design, face)) {
      for (const c of codes)
        issues.push({
          code: 'PRINT_CODE_FACE',
          at: at(face, c.slot.id),
          detail: 'a door code off the door face',
        });
      continue;
    }
    if (codes.length !== 1)
      issues.push({
        code: 'PRINT_CODE_COUNT',
        at: at(face),
        detail: `${codes.length} door codes, need 1`,
      });
    if (face.ref.face === 'solo' && !face.placed.some((p) => p.slot.type === 'typed'))
      issues.push({
        code: 'PRINT_CODE_TYPED',
        at: at(face),
        detail: 'a solo face needs the typed code',
      });
    const [first] = codes;
    if (first) {
      const door = checkDoorCode(face, first, issues);
      // The mono pass judges the fills and the slots that draw in mono alone; other patterns are judged in colour.
      const judged =
        ink === 'mono'
          ? {
              ...face,
              placed: face.placed.filter(
                (p) => p === first || p.slot.type === 'fill' || p.slot.ink === 'mono',
              ),
            }
          : face;
      checkGround(judged, first, door, ctx.motifData, issues, ctx.registered, ctx.palette);
      doors.set(`${face.ref.size}/${face.ref.twoSided}`, door);
      doorOf.set(face, door);
    }
  }
  for (const face of faces) {
    const door = doors.get(`${face.ref.size}/${face.ref.twoSided}`);
    const sameFace = isDoorFace(design, face);
    for (const p of face.placed)
      if (p.slot.type === 'barcode')
        checkSecondCode(face, p, door && { code: door, sameFace }, issues);
      else if (p.slot.type === 'typed') checkTyped(face, p, issues);
    checkZones(face, issues);
    checkText(face, issues);
    checkRefs(face, ctx, issues);
  }
  checkRegions(faces, doorOf, issues);
  return issues;
}
