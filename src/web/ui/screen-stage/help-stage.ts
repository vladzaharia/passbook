import { HELP_GROW_MIN_MS } from './budget.ts';
import type { HelpCue, HelpStage, ScreenSurface } from './types.ts';

/** Only `onway` takes the big stage, and never under reduced motion. */
export function helpStageFor(help: HelpCue, reduced: boolean): HelpStage {
  return help.phase === 'onway' && !reduced ? 'big' : 'seat';
}

/** The big stage grows at max(600 ms, the end of the screen's handoff). */
export function helpGrowAt(help: HelpCue): number {
  return Math.max(HELP_GROW_MIN_MS, help.handoffEndMs ?? 0);
}

/**
 * Leaving the big stage shrinks back to the seat, except on Lobby (every exit there is staff
 * arriving or the guest leaving) and on a rapid scan: both cut back at once.
 */
export function cutsBack(surface: ScreenSurface, rapid: boolean): boolean {
  return surface === 'lobby' || rapid;
}
