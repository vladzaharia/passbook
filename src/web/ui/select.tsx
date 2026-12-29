import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn.ts';
import { CONTROL, CONTROL_HEIGHT } from './input.tsx';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  /** Tooltip, for a disabled option's why. */
  title?: string;
  /** Decorative mark before the label, in the list and the trigger. */
  icon?: ReactNode;
}

export interface SelectProps {
  options: readonly SelectOption[];
  /** Toolbar and filter selects: the trigger reads "Label: value" and is the accessible name. */
  label?: string;
  /** A filter that differs from its default: accent-subtle fill. */
  set?: boolean;
  value?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  id?: string;
  name?: string;
  disabled?: boolean;
  /** A list of ten or so options: opens to 24rem before it scrolls, never past the window. */
  tall?: boolean;
  /** Preserve the entire label when similar choices must be distinguishable. */
  wrap?: boolean;
  className?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}

/** Option values cannot be empty strings (Radix); use a sentinel like "all". */
export function Select({
  options,
  value,
  onValueChange,
  placeholder = 'Select',
  label: prefix,
  set,
  className,
  id,
  name,
  disabled,
  tall,
  wrap,
  ...rest
}: SelectProps) {
  // An accessible name must contain the visible value (WCAG 2.5.3 label in name).
  const { 'aria-label': ariaLabel, ...other } = rest;
  const label = ariaLabel ?? prefix;
  const current = options.find((o) => o.value === value)?.label ?? (value ? '' : placeholder);
  const aria = {
    ...other,
    ...(label ? { 'aria-label': current ? `${label}: ${current}` : label } : {}),
  };
  return (
    <SelectPrimitive.Root
      value={value}
      onValueChange={onValueChange}
      name={name}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        id={id}
        className={cn(
          CONTROL,
          wrap ? 'min-h-9 py-1.5 pointer-coarse:min-h-11' : CONTROL_HEIGHT,
          'flex items-center justify-between gap-2 text-left',
          !wrap && 'whitespace-nowrap',
          set && 'border-accent bg-accent-subtle text-fg-strong',
          className,
        )}
        {...aria}
      >
        <span className="flex min-w-0 items-center gap-1">
          {prefix ? <span className="shrink-0 text-fg-muted">{prefix}:</span> : null}
          <span className={cn('min-w-0', wrap ? 'wrap-anywhere' : 'truncate')}>
            <SelectPrimitive.Value placeholder={placeholder} />
          </span>
        </span>
        <SelectPrimitive.Icon className="shrink-0">
          <ChevronDown aria-hidden className="size-4 text-fg-muted" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className={cn(
            'wl-pop origin-(--radix-select-content-transform-origin) z-50 min-w-(--radix-select-trigger-width) overflow-auto overscroll-contain rounded-md border border-border bg-surface-overlay p-1 shadow-elevation-2',
            wrap && 'max-w-(--radix-select-content-available-width) wrap-anywhere',
            tall
              ? 'max-h-[min(24rem,var(--radix-select-content-available-height))]'
              : 'max-h-[min(18rem,var(--radix-select-content-available-height))]',
          )}
        >
          <SelectPrimitive.Viewport>
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                title={o.title}
                className="relative flex min-h-8 cursor-pointer select-none items-center rounded-sm py-1.5 pr-3 pl-8 text-sm text-fg outline-hidden pointer-coarse:min-h-11 data-disabled:opacity-50 data-highlighted:bg-state-hover-tint data-highlighted:text-fg-strong"
              >
                <SelectPrimitive.ItemIndicator className="absolute left-2">
                  <Check aria-hidden className="size-4 text-accent-fg" />
                </SelectPrimitive.ItemIndicator>
                <SelectPrimitive.ItemText>
                  {o.icon ? (
                    <span className="inline-flex items-center gap-2">
                      {o.icon}
                      {o.label}
                    </span>
                  ) : (
                    o.label
                  )}
                </SelectPrimitive.ItemText>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
