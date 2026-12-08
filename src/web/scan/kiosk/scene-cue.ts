import type { KioskConfig } from '../../../shared/contracts/scan-kiosk.ts';
import type { CueOptions, ScreenCue, ScreenKeep } from '../../ui/screen-stage/types.ts';
import { offlineDesk } from './reduce.ts';
import type { KioskState } from './types.ts';

export type SceneLevel = 'off' | 'idle' | 'lively';

/**
 * The one place the Lobby reads its scenes level. L1 adds `KioskConfig.display.screen.scenes` to the
 * contract; until then every kiosk is `off`, so nothing is requested or mounted.
 */
export function sceneLevelOf(_config: KioskConfig | null | undefined): SceneLevel {
  return 'off';
}

export interface LobbyCue {
  cue: ScreenCue;
  options: CueOptions;
}

/** The handoff QR's box, in stage px, plus the 24 px nothing animated may enter. */
export const QR_MARGIN = 24;
export const padKeep = (kind: ScreenKeep['kind'], r: Omit<ScreenKeep, 'kind'>, by: number) =>
  ({
    kind,
    x: r.x - by,
    y: r.y - by,
    w: r.w + by * 2,
    h: r.h + by * 2,
  }) satisfies ScreenKeep;

/**
 * Lobby state to scene cue (PLAN section 8, Lobby addendum). Pure and cheap: it runs in render so the
 * cue commits with the verdict. Scenes get this enum and the options, never a view, name or text.
 * `qr` is the handoff QR box (already padded) while the welcome card shows one.
 */
export function lobbyCue(state: KioskState, qr?: ScreenKeep | null): LobbyCue {
  const scr = state.screen;
  const view = scr.s === 'view' ? scr.view : null;
  if (state.halt || view?.screen === 'closed' || view?.screen === 'paused')
    return { cue: 'sleep', options: {} };
  if (state.idle.warning) return { cue: 'busy', options: {} };
  switch (scr.s) {
    case 'help': {
      const phase =
        scr.phase === 'raising'
          ? 'raising'
          : scr.topic === 'kiosk_admit'
            ? 'admit'
            : scr.onTheWay
              ? 'onway'
              : 'nobody';
      return { cue: 'desk', options: { help: { phase }, id: scr.since } };
    }
    case 'view':
      if (view?.screen === 'welcome') {
        if (view.handoff) return { cue: 'rest', options: qr ? { look: qr, keeps: [qr] } : {} };
        return { cue: 'welcome', options: { id: scr.since } };
      }
      if (view?.screen === 'goodbye') return { cue: 'goodbye', options: { id: scr.since } };
      if (view?.screen === 'see_desk') return { cue: 'desk', options: { id: scr.since } };
      return { cue: 'busy', options: {} };
    case 'home':
      return offlineDesk(state) && !state.rosterQualifies
        ? { cue: 'desk', options: {} }
        : { cue: 'rest', options: {} };
    default:
      return { cue: 'busy', options: {} };
  }
}
