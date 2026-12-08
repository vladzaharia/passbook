// The scene-to-screen contract. Marquee (MQ-S) and Lobby (LB-S) send cues; SS2's scenes implement RigScreenSceneApi.
import type { SceneHandle, StageTheme } from '../scene-rig/types.ts';

export type ScreenSurface = 'marquee' | 'lobby';

/** What a screen tells the stage. Scenes get only this enum, never the view or any of its text. */
export type ScreenCue =
  | 'rest'
  | 'welcome'
  | 'goodbye'
  | 'partial'
  | 'desk'
  | 'busy'
  | 'offline'
  | 'sleep';

/** A partial's tone: `warn` and `stop` play the desk cue, `ok` its own act. */
export type CueTone = 'ok' | 'warn' | 'stop';

/** What a keep-out rectangle protects; props that touch one are hidden until they clear. */
export type KeepKind = 'words' | 'actions' | 'code' | 'staff' | 'corner' | 'head' | 'foot';

/** A rectangle in stage CSS px, relative to the slot's top left. */
export interface ScreenKeep {
  kind: KeepKind;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the help story plays: the Buddy seat, or the big stage under the words. */
export type HelpStage = 'seat' | 'big';

/**
 * The help card's phase. Only `onway` takes the big stage; `raising` and `admit` keep the seat;
 * `nobody` plays the calm desk pose instead of the story.
 */
export type HelpPhase = 'raising' | 'admit' | 'onway' | 'nobody';

export interface HelpCue {
  phase: HelpPhase;
  /** Ms from the cue at which the screen's own handoff ends; the grow waits for it (at least 600 ms). */
  handoffEndMs?: number;
}

export interface CueOptions {
  tone?: CueTone;
  help?: HelpCue;
  /** A rest that is a handoff (Lobby QR): the Buddy holds still and looks at this box. */
  look?: ScreenKeep;
  /** The keeps for this cue, when the words moved with it (Marquee: per verdict). */
  keeps?: readonly ScreenKeep[];
  /** Tells two equal cues apart (the scan id): the same cue with a new id plays again. */
  id?: string | number;
}

/** The stage a screen mounts in its slot. `destroy` releases every frame, timer and listener. */
export interface ScreenSceneHandle extends SceneHandle {
  cue(cue: ScreenCue, options?: CueOptions): void;
  /** Stops the clock and holds the current frame, synchronously. */
  pause(): void;
  resume(): void;
  /** New keep rects (resize, moved words): the scene lays out around them again. */
  setKeeps(keeps: readonly ScreenKeep[]): void;
}

/** What the stage reports for the device heartbeat (`stage: 'live' | 'still' | 'off'`). */
export type StageReport = 'live' | 'still' | 'off';

/** The animated levels; `off` never loads anything. */
export type LiveLevel = 'idle' | 'lively';

/** A pose the rig blends from when one scene replaces another (`s` is the Buddy's scale). */
export interface RigPose {
  s: number;
}

/** Options the stage passes when it mounts a screen scene; scenes read them as `ctx.opt`. */
export interface RigScreenMountOptions {
  theme: StageTheme;
  reduced: boolean;
  seed: number;
  level: LiveLevel | 'off';
  keeps: readonly ScreenKeep[];
  cue?: ScreenCue | 'checking' | 'handoff';
  tone?: CueTone;
  at?: number;
  story?: number;
  stage?: 'seat';
  /** Ms after the cue at which the big help stage grows. */
  grow?: number;
  bare?: boolean;
  flourish?: number;
  gold?: number;
  look?: ScreenKeep;
  breathe?: boolean;
  carry?: RigPose | null;
  enter?: boolean;
  /** Outline width in CSS px by the kit's thick-stroke rule for the layer's rendered height; the rig's `--sw`. */
  sw?: number;
  now?: () => number;
  raf?: (fn: (now: number) => void) => number;
  caf?: (id: number) => void;
}

/** The handle a screen scene returns. `pause(true)` holds the frame; `pause(false)` plays on. */
export interface RigScreenHandle {
  destroy(): void;
  pause(hold: boolean): void;
  calm(on: boolean): void;
  /** True while an act, a gag or a pose blend is running. */
  busy(): boolean;
  /** The Buddy's pose, passed as `carry` to the next mount. */
  pose(): RigPose | null;
  /** Blinks and eye darts; off before a frame is held, so none is caught mid-way. */
  blink(on: boolean): void;
  /** Lays the scene out again around new keep rects, at the same point of its act. */
  setKeeps(keeps: readonly ScreenKeep[]): void;
}

export interface RigScreenSceneApi {
  /** `rest` is the ms at which the scene's opening act settles into its pose. */
  def: { rest: number };
  mount(stageEl: Element, options: RigScreenMountOptions): RigScreenHandle;
}
