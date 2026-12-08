import type { StageTheme } from '../scene-rig/types.ts';
import type { SurfaceScenes } from './scene-map.ts';
import type { TimerDeps, VisibilitySource } from './stage-clock.ts';
import type * as T from './types.ts';

export interface ScreenStageOptions extends Partial<TimerDeps> {
  surface: T.ScreenSurface;
  scenes: SurfaceScenes;
  apis: Readonly<Record<string, T.RigScreenSceneApi>>;
  level: T.LiveLevel;
  theme: StageTheme;
  reduced: boolean;
  seed?: number;
  /** No room for a set: reactions only, and no rest bouts. */
  bare?: boolean;
  keeps?: readonly T.ScreenKeep[];
  /** The frame guard's storage key (`guardKey`) and store; without a key nothing is guarded. */
  guard?: { key: string; storage?: Pick<Storage, 'getItem' | 'setItem'> | null };
  visibility?: VisibilitySource;
  /** The outline width at mount time (`sceneStroke` of the layer's height). */
  stroke?: () => number;
  onReport?: (stage: T.StageReport) => void;
  now?: () => number;
  raf?: (fn: (now: number) => void) => number;
  caf?: (id: number) => void;
}

export interface ScreenStage extends T.ScreenSceneHandle {
  /** The frame guard's step, or a live level change: `off` drops to stills. */
  setLevel(level: T.LiveLevel | 'off'): void;
}

export interface Mounted {
  h: T.RigScreenHandle;
  slug: string;
  root: Element | null;
  held: boolean;
}
