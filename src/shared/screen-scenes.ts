import type { ScreenScenes } from './contracts/scan-settings-spec.ts';

export interface ScenesInput {
  /** What the guest screen was set to. */
  level: ScreenScenes;
  /** Buddy as it resolved for this screen. */
  buddy: boolean;
  whiteLabel: boolean;
  /** The platform kill switch (`SCREEN_SCENES_ENABLED` = "0"). */
  killed: boolean;
}

/** Scenes as the screen plays them: off on white-label, with Buddy off, or while killed. */
export function effectiveScenes(input: ScenesInput): ScreenScenes {
  if (input.whiteLabel || !input.buddy || input.killed) return 'off';
  return input.level;
}
