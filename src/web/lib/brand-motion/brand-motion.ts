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

/** Play one motion on a mark's svg. In and signature end on the rest pose; out ends with the mark gone. */
export async function playBrandMotion(
  svg: SVGSVGElement,
  brand: string,
  kind: MotionKind,
  style: LeaveStyle = 'retract',
): Promise<void> {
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
      throw new Error(`pb-brand-motion:engine has no motion ${String(kind)}`);
  }
}

/** Stop any motion and return the mark to its rest pose. */
export const stopBrandMotion = (svg: SVGSVGElement) => reset(svg);
