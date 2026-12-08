import { StaffHotspot as Hotspot } from '../../staff-sheet/staff-hotspot.tsx';
import { KIOSK_TIMING as T } from '../timing.ts';
import type { Dispatch } from './kiosk-chrome.tsx';

/** Lobby's staff entry: the shared hotspot, opening the staff screen. */
export function StaffHotspot({ dispatch }: { dispatch: Dispatch }) {
  return (
    <Hotspot
      testId="kiosk-staff-hotspot"
      holdMs={T.STAFF_HOLD}
      onOpen={() => dispatch({ type: 'open', to: 'staff' })}
    />
  );
}
