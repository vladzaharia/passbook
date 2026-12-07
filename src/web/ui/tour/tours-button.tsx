import { useRouterState } from '@tanstack/react-router';
import { Compass } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn.ts';
import { DropdownMenuItem } from '../dropdown-menu.tsx';
import { IconButton } from '../icon-button.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../popover.tsx';
import { toursPick } from './pick-flag.ts';
import { useTours } from './tour-host.tsx';
import './tours-button.css';

const ToursMenu = lazy(() =>
  import('./engine/tours-menu.tsx').then((m) => ({ default: m.ToursMenu })),
);

/** A tour is started and not running now. */
function useInProgress(): boolean {
  const tours = useTours();
  if (!tours) return false;
  const tour = Object.values(tours.progress).some(
    (r) => r.status !== 'done' && r.step > 0 && r.tourId !== tours.active,
  );
  const lesson = Object.values(tours.lessons).some(
    (r) =>
      r.status === 'started' && r.tourId !== tours.activeLesson && tours.canStartLesson(r.tourId),
  );
  return tour || lesson;
}

/** The accent dot on the Rehearsal button (and on the avatar on phones). */
export function ToursDot({ className }: { className?: string }) {
  const show = useInProgress();
  if (!show) return null;
  return (
    <span
      aria-hidden
      className={cn(
        'pointer-events-none absolute top-1 right-1 size-2 rounded-full bg-accent ring-2 ring-surface-page',
        className,
      )}
    />
  );
}

/** How long "Rehearsal is here" stays before it fades out by itself. */
export const POINTER_MS = 5000;
/** Covers the fade-out (`--wl-dur-exit`) before the pointer unmounts. */
export const POINTER_FADE_MS = 200;

/** "Rehearsal is here", once, under the button (under the avatar on phones). */
export function ToursPointer({ className }: { className?: string }) {
  const tours = useTours();
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const shown = Boolean(tours?.pointer);
  const clear = tours?.clearPointer;
  const [leaving, setLeaving] = useState(false);
  const first = useRef(pathname);

  useEffect(() => {
    if (!shown || !clear) return;
    setLeaving(false);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let fade: ReturnType<typeof setTimeout> | undefined;
    const hide = setTimeout(() => {
      if (reduced) return clear();
      setLeaving(true);
      fade = setTimeout(clear, POINTER_FADE_MS);
    }, POINTER_MS);
    // Listen from the next tick, so the click or key that ended the tour does not dismiss it.
    let listening: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
      listening = undefined;
      document.addEventListener('pointerdown', clear, true);
      document.addEventListener('keydown', clear, true);
    }, 0);
    return () => {
      clearTimeout(hide);
      clearTimeout(fade);
      clearTimeout(listening);
      document.removeEventListener('pointerdown', clear, true);
      document.removeEventListener('keydown', clear, true);
    };
  }, [shown, clear]);

  useEffect(() => {
    if (pathname !== first.current) {
      first.current = pathname;
      if (shown) clear?.();
    }
  }, [pathname, shown, clear]);

  if (!shown) return null;
  return (
    <span
      role="status"
      data-leaving={leaving || undefined}
      className={cn('wl-tours-pointer', className)}
    >
      Rehearsal is here
    </span>
  );
}

/**
 * The top bar's Rehearsal button (from 640 px) and its popover; on phones the account menu's Rehearsal
 * row opens the same popover as a bottom sheet. After an early end it points at itself once.
 */
export function ToursButton() {
  const tours = useTours();
  if (!tours) return null;
  const { pointer, menuOpen, setMenuOpen } = tours;
  return (
    <Popover
      open={menuOpen}
      onOpenChange={(open) => {
        setMenuOpen(open);
        if (open && pointer) tours.clearPointer();
      }}
    >
      <span className="relative max-sm:contents">
        <PopoverTrigger asChild>
          <IconButton
            label="Rehearsal"
            data-tour="tours-button"
            data-pointer={pointer || undefined}
            className="wl-tours-btn max-sm:hidden"
            icon={<Compass aria-hidden />}
          />
        </PopoverTrigger>
        <ToursDot className="max-sm:hidden" />
        <ToursPointer className="max-sm:hidden" />
      </span>
      <PopoverContent align="end" className="wl-action-sheet w-72 p-1.5 max-sm:w-auto">
        <Suspense fallback={<div className="h-40" />}>
          <ToursMenu tours={tours} onPick={() => setMenuOpen(false)} />
        </Suspense>
      </PopoverContent>
    </Popover>
  );
}

/** The phone's way in: a row in the account menu. */
export function ToursMenuItem() {
  const tours = useTours();
  if (!tours) return null;
  return (
    <DropdownMenuItem
      className="sm:hidden"
      data-tour="tours-button"
      onSelect={() => {
        tours.clearPointer();
        toursPick.current = true;
        // Open once the account menu is gone: while it exits, it takes focus back and the popover
        // would dismiss as focus-outside.
        let frames = 0;
        const open = () => {
          if (document.querySelector('[role="menu"]') && frames++ < 60) requestAnimationFrame(open);
          else tours.setMenuOpen(true);
        };
        requestAnimationFrame(open);
      }}
    >
      <Compass aria-hidden />
      <span className="flex-1">Rehearsal</span>
    </DropdownMenuItem>
  );
}
