// Timing and frame constants for the screen stage (PLAN §5, board stage.js). Byte budgets live in tools/check-bundle (SS1b).

/** A reaction within this of the last cuts straight to the pose; a bout waits this long after a rest cue. */
export const REACTION_QUIET_MS = 4000;
/** A rest bout plays at most this long, then the stage holds still at least REST_STILL_MS. */
export const REST_PLAY_MS = 45_000;
export const REST_STILL_MS = 45_000;
export const FLOURISH_GAP_MS = 30_000;
export const GOLD_GAP_MS = 600_000;
export const GOLD_ODDS = 150;
/** The help story loops until the next cue, at most this long, then holds its last pose. */
export const HELP_CAP_MS = 90_000;
/** The end of a bout: its props fade for this long before it is destroyed. */
export const OUT_MS = 280;
/** Gags after a react act, and a ceiling on how long that loop may run. */
export const LOOP_GAGS: readonly [number, number] = [2, 7];
export const LOOP_CAP_MS = 60_000;
/** A checking pose with no verdict holds its frame after this. */
export const CHECK_CAP_MS = 30_000;
/** A held pose blends for this long, then stops drawing. */
export const HOLD_BLEND_MS = 420;
/** The stage clock never steps more than this per frame. */
export const CLOCK_STEP_MAX_MS = 100;
/** The keep-out guard runs this often. */
export const KEEP_GUARD_MS = 200;

/** The big help stage grows no sooner than this after the cue, and never before the handoff ends. */
export const HELP_GROW_MIN_MS = 600;

/** Frame guard: windows of this many frames; a window is slow when its p90 delta exceeds FRAME_P90_MS. */
export const FRAME_WINDOW = 120;
export const FRAME_P90_MS = 34;
export const SLOW_WINDOWS = 2;
/** Or this many stalls longer than STALL_MS within STALL_SPAN_MS. */
export const STALL_MS = 250;
export const STALLS = 3;
export const STALL_SPAN_MS = 60_000;

/** Hidden pauses at once; hidden this long destroys the scene. */
export const HIDDEN_DESTROY_MS = 60_000;

/** Preload waits for an idle callback with this timeout, or this fallback delay without one. */
export const PRELOAD_IDLE_TIMEOUT_MS = 10_000;
export const PRELOAD_FALLBACK_MS = 3000;

/** The kit's thick-stroke rule: u = art height / 72; the outline is 1.25u, floored at 1.5 device px. */
export const ART_UNITS = 72;
export const LINE_UNITS = 1.25;
export const LINE_FLOOR_DEVICE_PX = 1.5;

/** The outline width in CSS px for art `artH` CSS px tall on a screen of `dpr`. */
export function sceneStroke(artH: number, dpr: number): number {
  return Math.max(LINE_FLOOR_DEVICE_PX / (dpr || 1), (LINE_UNITS * artH) / ART_UNITS);
}
