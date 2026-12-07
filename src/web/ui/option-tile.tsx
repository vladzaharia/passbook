import type { LucideIcon } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { cn } from '../lib/cn.ts';
import { TileFace } from './tile-face.tsx';

export interface OptionTileProps {
  name: string;
  value: string;
  label: ReactNode;
  /** One line; clamped. */
  description?: ReactNode;
  /** Under the text, outside the clamp: chips, a tag. */
  extra?: ReactNode;
  icon?: LucideIcon;
  /** A visual in place of the icon (template still, avatar). */
  media?: ReactNode;
  checked: boolean;
  onSelect: (value: string) => void;
  /** Enter or double-click: pick and move on (wizards advance). */
  onCommit?: (value: string) => void;
  disabled?: boolean;
  /** Merged into the card, after its defaults. */
  className?: string;
  /** False when the tile acts as a button: no radio dot. */
  mark?: boolean;
  /** `stack` (default): icon above the name. `row`: icon beside it. */
  layout?: 'row' | 'stack';
  /** The lesson target id (`data-tour`), on the radio. */
  'data-tour'?: string;
}

/**
 * A radio card: icon, name and a one-line description; the accent ring marks the choice. Native
 * radios in one name give arrow-key movement; Enter or double-click commits.
 */
export function OptionTile({
  name,
  value,
  label,
  description,
  extra,
  icon: Icon,
  media,
  checked,
  onSelect,
  onCommit,
  disabled,
  className,
  mark,
  layout,
  'data-tour': tour,
}: OptionTileProps) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      onDoubleClick={() => !disabled && onCommit?.(value)}
      className={cn(
        'group relative flex rounded-lg has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus',
        disabled ? 'cursor-not-allowed' : 'cursor-pointer',
      )}
    >
      <input
        id={id}
        type="radio"
        data-tour={tour}
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onSelect(value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onSelect(value);
            onCommit?.(value);
          }
        }}
        // Inside the card, so a click at the radio's own point lands on the tile.
        className="sr-only top-1/2 left-1/2"
      />
      <TileFace
        label={label}
        description={description}
        extra={extra}
        icon={Icon}
        media={media}
        checked={checked}
        gated={disabled}
        {...(mark === undefined ? {} : { mark })}
        {...(layout === undefined ? {} : { layout })}
        className={cn('w-full', className)}
      />
    </label>
  );
}
