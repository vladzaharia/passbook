import { Compass } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { cn } from '../../lib/cn.ts';
import { DropdownMenuItem } from '../dropdown-menu.tsx';
import { IconButton } from '../icon-button.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../popover.tsx';
import { toursPick } from './pick-flag.ts';
import { useTours } from './tour-host.tsx';
import { tourRows } from './tour-rows.ts';
import './tours-button.css';

const ToursMenu = lazy(() =>
  import('./engine/tours-menu.tsx').then((m) => ({ default: m.ToursMenu })),
);

/** A tour is started and not running now. */
function useInProgress(): boolean {
  const tours = useTours();
  if (!tours) return false;
  return Object.values(tours.progress).some(
    (r) => r.status !== 'done' && r.step > 0 && r.tourId !== tours.active,
  );
}

/** The accent dot on the Tours button (and on the avatar on phones). */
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

/** "Tours are here", once, under the button (under the avatar on phones). */
export function ToursPointer({ className }: { className?: string }) {
  const tours = useTours();
  if (!tours?.pointer) return null;
  return (
    <span role="status" className={cn('wl-tours-pointer', className)}>
      Tours are here
    </span>
  );
}

/**
 * The top bar's Tours button (from 640 px) and its popover; on phones the account menu's Tours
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
            label="Tours"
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
  const rows = tourRows(tours.progress);
  const done = rows.filter((r) => r.done).length;
  return (
    <DropdownMenuItem
      className="sm:hidden"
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
      <span className="flex-1">Tours</span>
      <span className="text-xs text-fg-muted tabular-nums">
        {done} of {rows.length}
      </span>
    </DropdownMenuItem>
  );
}
