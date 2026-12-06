import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { HOLDER_LIVE_COPY as COPY } from '@/shared/copy/holder-live.ts';
import { cn } from '../lib/cn.ts';
import { useResolvedTheme } from '../lib/theme.tsx';
import { Button, LivePlate, Skeleton } from '../ui/index.ts';
import { LiveCodeLockup } from '../ui/live-code-mark.tsx';
import { realClock, type TileClock, useHolderLive } from './use-holder-live.ts';

const onNet = (cb: () => void) => {
  addEventListener('online', cb);
  addEventListener('offline', cb);
  return () => {
    removeEventListener('online', cb);
    removeEventListener('offline', cb);
  };
};
const isOffline = () => navigator.onLine === false;

/** The warning colour takes over this long before the code ends. */
const WARN_MS = 5000;

const dataUri = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const clockText = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Re-renders each second while `on`, on the injected clock. */
function useNow(clock: TileClock, on: boolean): number {
  const [now, setNow] = useState(() => clock.now());
  useEffect(() => {
    if (!on) return;
    let handle: unknown;
    const tick = () => {
      setNow(clock.now());
      handle = clock.setTimer(tick, 1000);
    };
    tick();
    return () => clock.clearTimer(handle);
  }, [clock, on]);
  return now;
}

/** Keeps the screen on while a live code shows. Quietly nothing where the browser has no wake lock. */
function useAwake(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let gone = false;
    navigator.wakeLock
      .request('screen')
      .then((l) => {
        if (gone) void l.release();
        else lock = l;
      })
      .catch(() => {});
    return () => {
      gone = true;
      void lock?.release();
    };
  }, [on]);
}

/**
 * The live code of one rolling pass, drawn from `/me/passes/{id}/code` as an image. Only mount it for a rolling pass (a 404 reloads the page once). Stale dims the code with Retry; the plate says Code expired (Offline when the browser is); the box keeps its
 * height in every state.
 */
export function LiveCode({
  passId,
  clock = realClock,
  intervalS,
  className,
}: {
  passId: string;
  clock?: TileClock;
  /** Rotation interval; the countdown never runs longer than this. */
  intervalS?: number;
  className?: string;
}) {
  const { state, retry, ref } = useHolderLive(passId, { clock, intervalS });
  const theme = useResolvedTheme();
  const offline = useSyncExternalStore(onNet, isOffline, () => false);
  const live = state.kind === 'live';
  const now = useNow(clock, live);
  useAwake(live);
  const last = useRef('');
  if (state.kind === 'live') last.current = state.svg;
  const left = state.kind === 'live' ? state.validUntil - now : 0;
  const warn = live && left <= WARN_MS;
  // The bar is a share of the whole rotation interval, so a tile opened mid-step starts part-full.
  const span = intervalS
    ? intervalS * 1000
    : state.kind === 'live'
      ? state.validUntil - state.startedAt
      : 1;
  return (
    <section
      ref={ref}
      aria-label={COPY.title}
      className={cn(
        'relative mx-auto flex w-full max-w-[16rem] flex-col gap-2 rounded-lg border border-border bg-surface-raised p-3',
        className,
      )}
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-md bg-white">
        {state.kind === 'loading' ? (
          <Skeleton className="size-full" aria-label={COPY.loading} />
        ) : (
          <img
            alt={COPY.alt}
            src={last.current ? dataUri(last.current) : TRANSPARENT}
            className={cn(
              'size-full object-contain transition-opacity duration-300',
              state.kind === 'stale' && 'opacity-[.12]',
            )}
            draggable={false}
          />
        )}
        {state.kind === 'stale' ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface-raised/40">
            <span className="rounded-md bg-surface-raised">
              <Button size="sm" variant="outline" onClick={retry}>
                {COPY.retry}
              </Button>
            </span>
          </div>
        ) : null}
      </div>
      <div className="flex h-5 items-center">
        {state.kind === 'loading' ? null : (
          <LivePlate
            state={
              offline
                ? 'offline'
                : state.kind === 'stale'
                  ? 'expired'
                  : state.reconnecting
                    ? 'reconnecting'
                    : 'live'
            }
          />
        )}
      </div>
      <div className="flex h-5 items-center gap-2">
        <div className="h-1 flex-1 overflow-hidden rounded-full bg-state-hover-tint">
          <div
            className={cn('h-full origin-left rounded-full', warn ? 'bg-warning' : 'bg-accent')}
            style={{ transform: `scaleX(${live ? Math.max(0, Math.min(1, left / span)) : 0})` }}
          />
        </div>
        <span
          className={cn(
            'min-w-10 text-right text-xs tabular-nums',
            warn ? 'text-warning' : 'text-fg-muted',
          )}
        >
          {live && !state.reconnecting ? clockText(left) : ''}
        </span>
      </div>
      <div className="flex justify-center pt-1">
        <LiveCodeLockup size={24} scheme={theme} decorative />
      </div>
    </section>
  );
}

const TRANSPARENT = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
