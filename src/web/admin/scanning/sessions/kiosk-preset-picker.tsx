import type { LucideIcon } from 'lucide-react';
import { Search, SlidersHorizontal } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { cn } from '@/web/lib/cn.ts';
import { ChoiceMark } from '@/web/ui/tile-face.tsx';
import type { PresetChoice } from './kiosk-draft.ts';

export interface PresetTile {
  value: PresetChoice;
  label: string;
  icon: LucideIcon;
  /** The ways in beyond the pass. */
  line: string;
  /** What Find me asks for. */
  finds: string;
}

/** Enter on a focused radio picks it and moves on, instead of submitting the form with the old pick. */
const enterCommits = (commit: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  commit();
};

/** The tiles carry their own face: the kit's TileFace truncates the name and parks the mark over it. */
function Tile({
  tile,
  checked,
  index,
  onPick,
  onCommit,
}: {
  tile: PresetTile;
  checked: boolean;
  index: number;
  onPick: (value: PresetChoice) => void;
  onCommit: (value: PresetChoice) => void;
}) {
  const Icon = tile.icon;
  return (
    <label
      style={{ animationDelay: `${index * 28}ms` }}
      onDoubleClick={() => onCommit(tile.value)}
      className="group relative flex cursor-pointer rounded-lg [--wl-step-x:0px] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus motion-safe:animate-[wl-step-in_260ms_var(--wl-ease-out)_backwards]"
    >
      <input
        type="radio"
        name="kiosk-preset"
        value={tile.value}
        checked={checked}
        onChange={() => onPick(tile.value)}
        onKeyDown={enterCommits(() => onCommit(tile.value))}
        className="sr-only top-1/2 left-1/2"
      />
      <span
        className={cn(
          'flex w-full flex-col gap-3 rounded-lg border p-3 wl-colors',
          checked
            ? 'border-accent bg-accent-subtle shadow-[inset_0_0_0_1px_var(--pk-accent),0_1px_6px_-2px_var(--pk-accent)]'
            : 'border-border-strong bg-surface-raised group-hover:border-fg-muted',
        )}
      >
        <span className="flex items-center justify-between">
          <span
            aria-hidden
            className={cn(
              'inline-flex size-9 items-center justify-center rounded-md border bg-surface-sunken',
              checked ? 'border-accent bg-accent text-accent-on' : 'border-border text-fg-muted',
            )}
          >
            <Icon className="size-5" />
          </span>
          <ChoiceMark checked={checked} kind="radio" />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-semibold text-fg-strong">{tile.label}</span>
          <span className="text-xs">{tile.line}</span>
          <span title={tile.finds} className="mt-0.5 flex items-start gap-1 text-xs text-fg-muted">
            <Search aria-hidden className="mt-0.5 size-3 shrink-0" />
            <span className="min-w-0">{tile.finds}</span>
          </span>
        </span>
      </span>
    </label>
  );
}

/** The blank start, set apart from the presets. */
function Blank({
  checked,
  onPick,
  onCommit,
}: {
  checked: boolean;
  onPick: (value: PresetChoice) => void;
  onCommit: (value: PresetChoice) => void;
}) {
  return (
    <label
      onDoubleClick={() => onCommit('custom')}
      className="group relative flex cursor-pointer rounded-lg has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus"
    >
      <input
        type="radio"
        name="kiosk-preset"
        value="custom"
        checked={checked}
        onChange={() => onPick('custom')}
        onKeyDown={enterCommits(() => onCommit('custom'))}
        className="sr-only top-1/2 left-1/2"
      />
      <span
        className={cn(
          'flex min-h-12 w-full items-center gap-3 rounded-lg border border-dashed px-3 py-2 wl-colors',
          checked
            ? 'border-accent bg-accent-subtle'
            : 'border-border-strong group-hover:border-fg-muted',
        )}
      >
        <span
          aria-hidden
          className={cn(
            'inline-flex size-9 shrink-0 items-center justify-center rounded-md border bg-surface-sunken',
            checked ? 'border-accent/45 text-accent-fg' : 'border-border text-fg-muted',
          )}
        >
          <SlidersHorizontal className="size-5" />
        </span>
        <span className="flex-1 text-sm font-semibold text-fg-strong">Start blank</span>
        <ChoiceMark checked={checked} kind="radio" />
      </span>
    </label>
  );
}

/** Equal-height tiles, three across where the dialog allows, and a blank start below. */
export function PresetPicker({
  tiles,
  value,
  onPick,
  onCommit,
}: {
  tiles: readonly PresetTile[];
  value: PresetChoice | undefined;
  onPick: (value: PresetChoice) => void;
  /** Enter or double-click: pick and move on. */
  onCommit: (value: PresetChoice) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Preset" className="@container flex flex-col gap-4">
      <div className="grid auto-rows-fr grid-cols-1 gap-3 @[22rem]:grid-cols-2 @[34rem]:grid-cols-3">
        {tiles.map((t, i) => (
          <Tile
            key={t.value}
            tile={t}
            checked={value === t.value}
            index={i}
            onPick={onPick}
            onCommit={onCommit}
          />
        ))}
      </div>
      {tiles.length ? (
        <Blank checked={value === 'custom'} onPick={onPick} onCommit={onCommit} />
      ) : null}
    </div>
  );
}
