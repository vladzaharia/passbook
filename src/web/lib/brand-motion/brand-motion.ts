// The brand motion chunk's entry: loaded on demand by ui/brand-mark-motion.ts, never by an entry,
// the scanner, Lobby or Marquee screens, and never under reduced motion. Placements use the
// BrandMark `motion` prop, not this module.
import { askBuddyIn, askBuddyOut, wink } from './ask-buddy.ts';
import { reset } from './core.ts';
import { grow, type LeaveStyle, leave } from './engine.ts';
import {
  autoUp,
  badgeIn,
  liveCode,
  passPrint,
  type Signature,
  tag,
  trueTag,
} from './signatures.ts';
import { lobby, marquee, montage, rehearsal } from './signatures-stage.ts';

export type { LeaveStyle };

/** One signature per brand. QuadCode has none: it gets the generic in only. */
export const SIGNATURES: Readonly<Record<string, Signature>> = {
  livecode: liveCode,
  truetag: trueTag,
  tag,
  passprint: passPrint,
  badgein: badgeIn,
  autoup: autoUp,
  montage,
  marquee,
  lobby,
  rehearsal,
  askbuddy: wink,
};

export type MotionKind = 'in' | 'signature' | 'out';

/** Names this chunk in a build (tools/check-bundle.ts); also the svg property that holds the playing kind. */
export const BRAND_MOTION_MARKER = 'pb-brand-motion:engine';
type Marked = SVGSVGElement & { [BRAND_MOTION_MARKER]?: MotionKind };

/** Play one motion on a mark's svg. In and signature end on the rest pose; out ends with the mark gone. */
export async function playBrandMotion(
  svg: SVGSVGElement,
  brand: string,
  kind: MotionKind,
  style: LeaveStyle = 'retract',
): Promise<void> {
  (svg as Marked)[BRAND_MOTION_MARKER] = kind;
  await play(svg, brand, kind, style);
  if ((svg as Marked)[BRAND_MOTION_MARKER] === kind) delete (svg as Marked)[BRAND_MOTION_MARKER];
}

async function play(svg: SVGSVGElement, brand: string, kind: MotionKind, style: LeaveStyle) {
  const buddy = brand === 'askbuddy';
  switch (kind) {
    case 'in':
      if (!buddy) return grow(svg);
      reset(svg);
      await askBuddyIn(svg);
      return reset(svg);
    case 'signature': {
      reset(svg);
      await SIGNATURES[brand]?.(svg);
      return reset(svg);
    }
    case 'out':
      reset(svg);
      return buddy ? askBuddyOut(svg) : leave(svg, style);
    default:
      throw new Error(`${BRAND_MOTION_MARKER} has no motion ${String(kind)}`);
  }
}

/** Stop any motion and return the mark to its rest pose. */
export function stopBrandMotion(svg: SVGSVGElement): void {
  delete (svg as Marked)[BRAND_MOTION_MARKER];
  reset(svg);
}
