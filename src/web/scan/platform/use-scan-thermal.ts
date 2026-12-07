import type { MachineEvent } from '../machine/access-events.ts';
import type { ScanRuntime } from './runtime.ts';
import { useThermalState } from './thermal-state.ts';
import { useThermalCamera } from './use-thermal-camera.ts';

/** The scanner's `thermal` card: the shell's heat state, with the camera held off on a rise into `off`. */
export function useScanThermal(
  runtime: ScanRuntime,
  dispatch: (event: MachineEvent) => void,
  open: (type: boolean) => void,
) {
  const hot = useThermalCamera(useThermalState(), runtime.camera, (status) =>
    dispatch({ type: 'camera', status }),
  );
  return hot.card(open);
}
