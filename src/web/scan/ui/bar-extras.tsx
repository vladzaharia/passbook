import { Flashlight, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { CountUp } from '../../ui/count-up.tsx';
import { ActionButton } from './action-button.tsx';
import { ACCESS_COPY } from './copy-access.ts';

/**
 * The input bar's right side: what a door adds to the camera, NFC and type toggles. Each shows only
 * where it applies: Who's in at a desk with a tracked place, the direction button on a Both
 * handheld, Accepted passes, and the torch where the camera has one.
 */
export function BarExtras({
  onTorch,
  torchOn,
  canTorch = false,
  inside,
  direction,
  accepted,
}: {
  onTorch?: () => void;
  torchOn?: boolean;
  canTorch?: boolean;
  inside?: { count: number; onOpen: () => void } | undefined;
  direction?: ReactNode;
  accepted?: ReactNode;
}) {
  return (
    <>
      {inside ? (
        <ActionButton data-testid="scan-inside-open" onClick={inside.onOpen}>
          <Users aria-hidden size={20} className="scan-dock-icon-extra" />
          {ACCESS_COPY.inside.open}
          <CountUp value={inside.count} className="scan-dock-count" />
        </ActionButton>
      ) : null}
      {direction}
      {accepted}
      {canTorch ? (
        <ActionButton
          shape="square"
          aria-label="Torch"
          aria-pressed={torchOn ?? false}
          onClick={onTorch}
        >
          <Flashlight aria-hidden size={22} />
        </ActionButton>
      ) : null}
    </>
  );
}
