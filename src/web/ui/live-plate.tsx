import { useEffect, useRef } from 'react';
import type { LivePaint } from '@/shared/contracts/rolling-wallets.ts';
import type { LiveCodeScheme } from '@/shared/live-code-mark.ts';
import { LIVE_PLATE_MARK, LIVE_PLATE_WORD, type LivePlateState } from '@/shared/live-plate.ts';
import { cn } from '../lib/cn.ts';
import { type LiveCodeMotionHandle, liveCodeMotion } from '../lib/live-code-motion.ts';
import { useResolvedTheme } from '../lib/theme.tsx';
import { LiveCodeMark } from './live-code-mark.tsx';

export type { LivePlateState };

/**
 * The mark and the word of a holder's live code, one state at a time. The live mark loops (shimmer and
 * lap), the reconnecting mark drifts; offline and expired stay still. `paint` is the org's colours as
 * the server resolved them; without it the mark is Foil Run.
 */
export function LivePlate({
  state,
  scheme,
  size = 20,
  className,
  paint,
  fresh,
}: {
  state: LivePlateState;
  /** Defaults to the theme on screen. */
  scheme?: LiveCodeScheme;
  size?: number;
  className?: string;
  paint?: LivePaint | null | undefined;
  /** Changes with every new code: pops come sooner and the ring laps fast for a moment. */
  fresh?: string | undefined;
}) {
  const theme = useResolvedTheme();
  const shown = scheme ?? theme;
  const host = useRef<HTMLSpanElement>(null);
  const motion = useRef<LiveCodeMotionHandle | null>(null);
  const lastFresh = useRef(fresh);
  const colours = paint?.[shown];
  // biome-ignore lint/correctness/useExhaustiveDependencies: the mark is redrawn by state, scheme and paint
  useEffect(() => {
    const svg = host.current?.querySelector('svg');
    if (!svg) return;
    const handle = liveCodeMotion().attach(svg);
    motion.current = handle;
    return () => {
      handle.dispose();
      motion.current = null;
    };
  }, [state, shown, colours]);
  useEffect(() => {
    if (lastFresh.current !== fresh) motion.current?.fresh();
    lastFresh.current = fresh;
  }, [fresh]);
  return (
    <span
      ref={host}
      data-plate={state}
      {...(state === 'live' ? { 'data-lc-run': '' } : {})}
      className={cn(
        'inline-flex items-center gap-1.5 text-xs font-medium',
        state === 'offline' ? 'text-[var(--lc-offline)]' : 'text-fg-muted',
        className,
      )}
    >
      <LiveCodeMark
        size={size}
        state={LIVE_PLATE_MARK[state]}
        scheme={shown}
        {...(colours
          ? { tone: 'brand' as const, paint: { stops: colours.ring, head: colours.head } }
          : {})}
        decorative
      />
      <span aria-hidden="true">{LIVE_PLATE_WORD[state]}</span>
      <span role="status" className="sr-only">
        {LIVE_PLATE_WORD[state]}
      </span>
    </span>
  );
}
