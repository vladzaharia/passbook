import { Check, Smartphone, Store, Tv } from 'lucide-react';
import { type ComponentType, type KeyboardEvent, useRef } from 'react';
import { cn } from '@/web/lib/cn.ts';
import type { DeviceKind } from './add-device-draft.ts';

const TILES: {
  id: DeviceKind | 'kiosk';
  label: string;
  Icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}[] = [
  { id: 'staff', label: 'Staff device', Icon: Smartphone },
  { id: 'screen', label: 'Screen', Icon: Tv },
  { id: 'kiosk', label: 'Kiosk', Icon: Store },
];

/** The three kinds. Kiosk shows, but its wizard is not built yet. */
export function KindTiles({
  value,
  onChange,
}: {
  value: DeviceKind;
  onChange: (kind: DeviceKind) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (e: KeyboardEvent, at: number) => {
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    for (let i = 1; i <= TILES.length; i++) {
      const to = (at + step * i + TILES.length * i) % TILES.length;
      const tile = TILES[to];
      if (tile && tile.id !== 'kiosk') {
        onChange(tile.id);
        refs.current[to]?.focus();
        return;
      }
    }
  };
  return (
    <div
      role="radiogroup"
      aria-label="Kind"
      className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-3"
    >
      {TILES.map(({ id, label, Icon }, at) => {
        const unavailable = id === 'kiosk';
        const selected = id === value;
        return (
          // biome-ignore lint/a11y/useSemanticElements: a radio tile with roving focus, as the segmented control
          <button
            key={id}
            ref={(el) => {
              refs.current[at] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-disabled={unavailable || undefined}
            aria-label={unavailable ? `${label}, not available yet` : label}
            tabIndex={selected ? 0 : -1}
            onClick={() => id !== 'kiosk' && onChange(id)}
            onKeyDown={(e) => move(e, at)}
            className={cn(
              'flex min-w-0 items-center gap-3 rounded-lg border p-4 text-left wl-colors sm:flex-col sm:items-start sm:gap-6',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
              unavailable
                ? 'cursor-not-allowed border-border bg-surface-sunken opacity-60'
                : selected
                  ? 'cursor-pointer border-accent bg-accent-subtle'
                  : 'cursor-pointer border-border-strong bg-surface-raised hover:bg-state-hover-tint',
            )}
          >
            <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-surface-sunken">
              <Icon aria-hidden className="size-5 text-fg-muted" />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-2 text-sm font-semibold text-fg-strong">
                {label}
                {selected ? <Check aria-hidden className="size-4 text-accent-fg" /> : null}
              </span>
              {unavailable ? (
                <span className="block text-xs text-fg-muted">Not available yet</span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
