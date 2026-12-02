import { Check, Smartphone, Store, Tv } from 'lucide-react';
import { type ComponentType, type KeyboardEvent, useRef } from 'react';
import { cn } from '@/web/lib/cn.ts';
import type { DeviceKind } from './add-device-draft.ts';

const TILES: {
  id: DeviceKind;
  label: string;
  Icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}[] = [
  { id: 'staff', label: 'Staff device', Icon: Smartphone },
  { id: 'screen', label: 'Screen', Icon: Tv },
];

const TILE =
  'flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border p-4 text-left wl-colors sm:flex-col sm:items-start sm:gap-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
const IDLE = 'border-border-strong bg-surface-raised hover:bg-state-hover-tint';

/** Staff device and Screen are radios; Kiosk is a button that opens its own wizard. */
export function KindTiles({
  value,
  onChange,
  onKiosk,
}: {
  value: DeviceKind;
  onChange: (kind: DeviceKind) => void;
  onKiosk: () => void;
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
    const to = (at + step + TILES.length) % TILES.length;
    const tile = TILES[to];
    if (!tile) return;
    onChange(tile.id);
    refs.current[to]?.focus();
  };
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-3">
      <div
        role="radiogroup"
        aria-label="Kind"
        className="grid min-w-0 gap-3 sm:col-span-2 sm:grid-cols-2"
      >
        {TILES.map(({ id, label, Icon }, at) => {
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
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(id)}
              onKeyDown={(e) => move(e, at)}
              className={cn(TILE, selected ? 'border-accent bg-accent-subtle' : IDLE)}
            >
              <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-surface-sunken">
                <Icon aria-hidden className="size-5 text-fg-muted" />
              </span>
              <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-strong">
                {label}
                {selected ? <Check aria-hidden className="size-4 text-accent-fg" /> : null}
              </span>
            </button>
          );
        })}
      </div>
      <button type="button" onClick={onKiosk} className={cn(TILE, IDLE)}>
        <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-surface-sunken">
          <Store aria-hidden className="size-5 text-fg-muted" />
        </span>
        <span className="text-sm font-semibold text-fg-strong">Kiosk</span>
      </button>
    </div>
  );
}
