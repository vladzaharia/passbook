import { STEP_UP_COPY } from '@/shared/copy/step-up.ts';
import { useSession } from '../../lib/session.ts';
import { ELEVATION_LAST_MS, elevationLeftMs, formatCountdown } from '../../lib/step-up.ts';
import { WalletArt } from '../art/wallet.tsx';
import { useNow } from '../rel-time.tsx';
import '../step-up.css';

/** The Console header's "Elevated 9:41" while the last sign-in still counts as recent; gold in the last minute, gone at 0. */
export function ElevatedChip({ now: fixed }: { now?: number }) {
  const { session } = useSession();
  const tick = useNow(1000, elevationLeftMs(session, Date.now()) > 0);
  const now = fixed ?? tick;
  const left = elevationLeftMs(session, now);
  if (left <= 0) return null;
  return (
    <span
      data-elevated=""
      data-bar-extra
      data-last={left <= ELEVATION_LAST_MS ? '' : undefined}
      title={STEP_UP_COPY.chip.title}
      className="elevated-chip max-sm:px-1.5"
    >
      <span className="flex max-sm:hidden">
        <WalletArt size="xs" mood="happy" still beat={false} className="size-6 shrink-0" />
      </span>
      <span className="max-sm:sr-only">{STEP_UP_COPY.chip.label}</span>
      <span className="font-mono tabular-nums" role="timer">
        {formatCountdown(left)}
      </span>
    </span>
  );
}
