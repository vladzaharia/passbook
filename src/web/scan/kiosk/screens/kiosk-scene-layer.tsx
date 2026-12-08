import type { RefObject } from 'react';
import { ScreenStageSlot, type SlotImporters } from '../../../ui/screen-stage/slot.tsx';
import { usePrefersReducedMotion } from '../../ui/checking/use-checking-label.ts';
import { lobbyCue, type SceneLevel } from '../scene-cue.ts';
import type { StageReport } from '../stage-types.ts';
import type { KioskState } from '../types.ts';
import './kiosk-scene.css';
import { sceneTheme, useSceneKeeps } from './use-scene-keeps.ts';

/**
 * The Lobby's scene layer: the stage slot behind the screen's body, inside the drift element. The cue is
 * worked out in render so it commits with the verdict; the slot pauses in the layout effect and plays
 * two frames on, and requests its chunk only on an idle callback after the first rest. Only rendered
 * when the scenes level is not `off`.
 */
export function KioskSceneLayer({
  state,
  level,
  shift,
  onReport,
  importers,
}: {
  state: KioskState;
  level: Exclude<SceneLevel, 'off'>;
  shift: RefObject<HTMLElement | null>;
  onReport: (report: StageReport) => void;
  /** Tests and the gallery stand in the stage's chunks. */
  importers?: SlotImporters | undefined;
}) {
  const reduced = usePrefersReducedMotion();
  const scr = state.screen;
  const handoff = scr.s === 'view' && scr.view.screen === 'welcome' && Boolean(scr.view.handoff);
  const { keeps, qr } = useSceneKeeps(shift, true, `${scr.s}:${handoff}:${state.halt}`);
  const { cue, options } = lobbyCue(state, qr);
  return (
    <ScreenStageSlot
      surface="lobby"
      level={level}
      cue={cue}
      cueOptions={options}
      theme={sceneTheme()}
      reduced={reduced}
      {...(state.config ? { revision: state.config.configEpoch } : {})}
      keeps={keeps}
      onReport={onReport}
      {...(importers ? { importers } : {})}
    />
  );
}
