// The brand motion chunk's entry: loaded on demand by ui/brand-mark-motion.ts, never by an entry,
// the scanner, Lobby or Marquee screens, and never under reduced motion. Placements use the
// BrandMark `motion` prop, not this module.
import { askBuddyIn, askBuddyOut, wink } from './ask-buddy.ts';
import { buddyIn, buddyTuck } from './buddy.ts';
import { reset } from './core.ts';
import { grow, type LeaveStyle, leave } from './engine.ts';
import { logoIn, logoOut } from './logo.ts';
import {
  autoUp,
  badgeIn,
  greenlightOff,
  greenlightOn,
  liveCode,
  passPrint,
  type Signature,
  tag,
  trueTag,
} from './signatures.ts';
import { lobby, marquee, montage, rehearsal } from './signatures-stage.ts';

export type { LeaveStyle };

/** One signature per brand. QuadCode has none: it gets the generic in only. Greenlight's `out` is its off. */
export const SIGNATURES: Readonly<Record<string, Signature>> = {
  livecode: liveCode,
  truetag: trueTag,
  tag,
  passprint: passPrint,
  badgein: badgeIn,
  greenlight: greenlightOn,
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
      if (brand === 'greenlight') return void (await greenlightOff(svg));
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

/** The logo: in ends on the rest pose, out ends with the mark still (the page leaves). */
export async function playLogo(
  svg: SVGSVGElement,
  kind: 'in' | 'out',
  opts: { word?: Element | null; onStart?: () => void } = {},
): Promise<void> {
  reset(svg);
  if (kind === 'out') {
    const p = logoOut(svg, opts.word);
    opts.onStart?.();
    return void (await p);
  }
  const p = logoIn(svg, opts.word);
  opts.onStart?.();
  await p;
  reset(svg);
}

/**
 * Buddy motions. Inflate ends on the rest pose; Tuck and Snap end with the Buddy gone. `onStart`
 * fires once the first frame is posed, so the caller can lift its hiding rule without a flash.
 */
export async function playBuddy(
  svg: SVGSVGElement,
  kind: 'in' | 'tuck' | 'snap',
  onStart?: () => void,
): Promise<void> {
  reset(svg);
  if (kind === 'tuck') {
    const p = buddyTuck(svg);
    onStart?.();
    return void (await p);
  }
  if (kind === 'snap') {
    // Its own chunk, fetched on the first Snap: most sessions never pay for it.
    const { buddySnap } = await import('./dust.ts');
    const p = buddySnap(svg);
    onStart?.();
    return void (await p);
  }
  const p = buddyIn(svg);
  onStart?.();
  await p;
  reset(svg);
}
