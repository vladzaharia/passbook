import { Minus, Plus } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { cn } from '../lib/cn.ts';
import { IconButton } from './icon-button.tsx';
import { CONTROL_HEIGHT } from './input.tsx';

export interface NumberStepperProps {
  /** Accessible name of the value. */
  label: string;
  value: number;
  onValueChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  /** Words after the value ("per manager per hour"). */
  unit?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * A bounded whole number with − and + either side: a spinbutton (arrows, Page keys, Home/End),
 * the same height as the other controls. For small ranges where typing is slower than tapping.
 */
export function NumberStepper({
  label,
  value,
  onValueChange,
  min,
  max,
  step = 1,
  unit,
  disabled = false,
  className,
}: NumberStepperProps) {
  const set = (next: number) => {
    const clamped = Math.min(max, Math.max(min, next));
    if (clamped !== value) onValueChange(clamped);
  };
  const keys: Record<string, number> = {
    ArrowUp: value + step,
    ArrowRight: value + step,
    ArrowDown: value - step,
    ArrowLeft: value - step,
    PageUp: value + step * 10,
    PageDown: value - step * 10,
    Home: min,
    End: max,
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const next = keys[e.key];
    if (next === undefined || disabled) return;
    e.preventDefault();
    set(next);
  };
  return (
    <div className={cn('inline-flex items-center gap-3', className)}>
      <div
        className={cn(
          CONTROL_HEIGHT,
          'inline-flex items-center rounded-md border border-border-strong bg-(--wl-field)',
          disabled && 'opacity-50',
        )}
      >
        <IconButton
          label={`Decrease ${label}`}
          icon={<Minus aria-hidden />}
          size="md"
          className="aspect-square h-full size-auto pointer-coarse:size-auto"
          disabled={disabled || value <= min}
          onClick={() => set(value - step)}
          tabIndex={-1}
        />
        <div
          role="spinbutton"
          tabIndex={disabled ? -1 : 0}
          aria-label={label}
          aria-valuenow={value}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-disabled={disabled || undefined}
          onKeyDown={onKeyDown}
          className={cn(
            'h-full inline-flex min-w-10 items-center justify-center px-1 font-semibold text-fg-strong text-sm tabular-nums',
            'rounded-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus',
          )}
        >
          {value}
        </div>
        <IconButton
          label={`Increase ${label}`}
          icon={<Plus aria-hidden />}
          size="md"
          className="aspect-square h-full size-auto pointer-coarse:size-auto"
          disabled={disabled || value >= max}
          onClick={() => set(value + step)}
          tabIndex={-1}
        />
      </div>
      {unit ? <span className="text-fg-muted text-sm">{unit}</span> : null}
    </div>
  );
}
