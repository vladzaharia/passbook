import { HOLDER_COPY } from '@/shared/copy/holder.ts';
import { HOLDER_LIVE_COPY } from '@/shared/copy/holder-live.ts';
import { LIVE_CODE_COPY } from '@/shared/copy/live-code.ts';
import type { LiveCodeScheme, LiveCodeState } from '@/shared/live-code-mark.ts';
import { cn } from '../lib/cn.ts';
import { useResolvedTheme } from '../lib/theme.tsx';
import { LiveCodeMark } from './live-code-mark.tsx';

export type LivePlateState = 'live' | 'reconnecting' | 'offline' | 'expired';

const MARK: Record<LivePlateState, LiveCodeState> = {
  live: 'open',
  reconnecting: 'reconnecting',
  offline: 'offline',
  expired: 'expired',
};
const WORD: Record<LivePlateState, string> = {
  live: LIVE_CODE_COPY.name,
  reconnecting: HOLDER_LIVE_COPY.reconnecting,
  offline: HOLDER_LIVE_COPY.offline,
  expired: HOLDER_COPY.liveStale,
};

/** The mark and the word of a holder's live code, one state at a time. Static; motion comes later. */
export function LivePlate({
  state,
  scheme,
  size = 20,
  className,
}: {
  state: LivePlateState;
  /** Defaults to the theme on screen. */
  scheme?: LiveCodeScheme;
  size?: number;
  className?: string;
}) {
  const theme = useResolvedTheme();
  return (
    <span
      data-plate={state}
      className={cn(
        'inline-flex items-center gap-1.5 text-xs font-medium',
        state === 'offline' ? 'text-[var(--lc-offline)]' : 'text-fg-muted',
        className,
      )}
    >
      <LiveCodeMark size={size} state={MARK[state]} scheme={scheme ?? theme} decorative />
      {WORD[state]}
    </span>
  );
}
