import { type ReactNode, useEffect, useState } from 'react';
import type { ShownDirection } from '../machine/direction-view.ts';
import { useScanMachine } from '../machine/use-scan-machine.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import { BarExtras } from './bar-extras.tsx';
import { DirectionButton } from './direction-button.tsx';

/** The bar's extras wired to the runtime: the torch follows the camera and drops when it stops. */
export function LoopBarExtras({
  runtime,
  onError,
  inside,
  handheld,
  direction,
  accepted,
}: {
  runtime: ScanRuntime;
  onError: (message: string) => void;
  inside?: { count: number; onOpen: () => void } | undefined;
  /** A Both scanner on a handheld shows the direction button; `onCycle` only on a Both scanner. */
  handheld?: boolean;
  direction?: { value: ShownDirection; onCycle?: () => void } | undefined;
  accepted?: ReactNode;
}) {
  const { state } = useScanMachine();
  const [torch, setTorch] = useState(false);
  useEffect(() => {
    if (state.camera !== 'live') setTorch(false);
  }, [state.camera]);
  return (
    <BarExtras
      inside={inside}
      direction={
        handheld && direction?.onCycle ? (
          <DirectionButton value={direction.value} onCycle={direction.onCycle} />
        ) : null
      }
      accepted={accepted}
      canTorch={runtime.camera.hasTorch()}
      torchOn={torch}
      onTorch={() => {
        void runtime.camera
          .toggleTorch()
          .then(setTorch, () => onError('Torch unavailable. Check camera access.'));
      }}
    />
  );
}
