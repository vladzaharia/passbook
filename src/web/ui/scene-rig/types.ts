// The scene contract the rig implements, shared by the error stage and the screen stage.
export type StageTheme = 'light' | 'dark';

export interface SceneMountOptions {
  theme: StageTheme;
  reduced: boolean;
  seed?: number;
  cardEl?: Element | null;
  /** Injected clock for tests; the browser's by default. */
  now?: () => number;
  raf?: (fn: (now: number) => void) => number;
  caf?: (id: number) => void;
}

export interface SceneHandle {
  destroy(): void;
  /** Plays the Tuck (280 ms) and calls `done`; the caller destroys after. */
  leave?(done: () => void): void;
}

export interface SceneApi {
  mount(stageEl: Element, options: SceneMountOptions): SceneHandle;
}

declare global {
  // The rig registers each scene here when its chunk evaluates.
  var ErrorScenes: Record<string, SceneApi> | undefined;
}
