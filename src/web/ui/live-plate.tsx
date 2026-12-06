import type { LiveCodeScheme } from '@/shared/live-code-mark.ts';
import { LIVE_PLATE_MARK, LIVE_PLATE_WORD, type LivePlateState } from '@/shared/live-plate.ts';
import { cn } from '../lib/cn.ts';
import { useResolvedTheme } from '../lib/theme.tsx';
import { LiveCodeMark } from './live-code-mark.tsx';

export type { LivePlateState };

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
      <LiveCodeMark
        size={size}
        state={LIVE_PLATE_MARK[state]}
        scheme={scheme ?? theme}
        decorative
      />
      <span aria-hidden="true">{LIVE_PLATE_WORD[state]}</span>
      <span role="status" className="sr-only">
        {LIVE_PLATE_WORD[state]}
      </span>
    </span>
  );
}
