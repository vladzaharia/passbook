import { useCallback, useEffect, useRef, useState } from 'react';
import type { ThermalState } from '../../../shared/contracts/native-device-mode.ts';
import type { ThermalLevel } from '../result/thermal-card.tsx';

/**
 * The camera follows the phone's heat: it stops on the way into `off`, and stays off when the phone
 * cools. Staff turn it back on, and it is not stopped again until the next climb into `off`.
 */
export function useThermalCamera(
  heat: ThermalState,
  camera: { start(): void; stop(): void },
  setStatus: (status: 'off') => void,
) {
  const [held, setHeld] = useState(false);
  const prev = useRef<ThermalState>('nominal');
  const turnOff = useCallback(() => {
    camera.stop();
    setStatus('off');
    setHeld(true);
  }, [camera, setStatus]);
  useEffect(() => {
    if (heat === 'off' && prev.current !== 'off') turnOff();
    prev.current = heat;
  }, [heat, turnOff]);
  const turnOn = useCallback(() => {
    setHeld(false);
    camera.start();
  }, [camera]);
  /** The shell's `thermal` prop: a card while hot, or while the camera waits to be turned on. */
  const card = (type: (on: boolean) => void) =>
    heat === 'nominal' && !held
      ? undefined
      : {
          level: (heat === 'nominal' ? 'cooled' : heat) as ThermalLevel,
          onCameraOff: turnOff,
          ...(held ? { onCameraOn: turnOn } : {}),
          onType: () => type(true),
        };
  return { held, turnOff, turnOn, card };
}
