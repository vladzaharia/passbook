// The logo's and the Buddy's timing, in one place. The lockup (ui/layout/surface-lockup.tsx) reads
// the logo's total; the lazy motion chunk (lib/brand-motion/logo.ts, buddy.ts) reads the beats. Kept
// out of lib/brand-motion so an entry can import it without pulling the chunk.

/** Pace retimes the draws, rises and settles (by 1/pace); the beats below keep their length. */
export const LOGO_PACE = 0.65;
export const BUDDY_PACE = 0.75;

export const HOLD_MS = 240;
export const WINK_MS = 180;
export const EYES_MS = 150;
export const FAN_MS = 170;
export const NEUTRAL_MS = 380;
export const EXPR_MS = 200;
export const TUCK_MS = 280;
/** How long a hello waits for the motion chunk before the mark shows at rest and skips the animation. */
export const HELLO_DEADLINE_MS = 400;
/** The word follows the mark: a clip from the left (before the pace is applied). */
export const WORD_AT_MS = 280;
export const WORD_MS = 320;
/** Snap, the Buddy's dust-away goodbye. */
export const SNAP_MS = 2900;

/** Clasp: the pocket draws, the passes rise and fan, the eyes open; then a hold and the wink. */
export function logoT(pace = LOGO_PACE) {
  const s = 1 / pace;
  const settle = Math.max(620 * s, 490 * s + FAN_MS, 600 * s);
  return { s, settle, wink: settle + HOLD_MS, total: Math.round(settle + HOLD_MS + WINK_MS) };
}

/** Inflate: the body springs up, the passes unfold, the eyes open on a neutral face, then the mood, then a wink. */
export function buddyT(pace = BUDDY_PACE) {
  const s = 1 / pace;
  const open = 140 + 620 * s;
  const settle = Math.max(140 + 720 * s, open + 140);
  const face = settle + NEUTRAL_MS;
  return {
    s,
    open,
    face,
    wink: face + EXPR_MS + HOLD_MS,
    total: Math.round(face + EXPR_MS + HOLD_MS + WINK_MS),
  };
}

/** The logo's entrance (the lockup's word waits this long) and its exit. */
export const LOGO_IN_MS = logoT().total;
export const LOGO_OUT_MS = Math.round(logoT().settle);
export const BUDDY_IN_MS = buddyT().total;
