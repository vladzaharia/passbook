import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Command } from 'cmdk';
import { Check, ChevronDown, Plus, TriangleAlert } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { cn } from '../lib/cn.ts';
import { CONTROL, CONTROL_HEIGHT } from './input.tsx';
import type { SelectOption } from './select.tsx';

export interface ComboboxOption extends SelectOption {
  /** Leading visual (avatar, icon), shown in the list and the trigger. */
  icon?: ReactNode;
  /** Muted line under the name, e.g. "Season Pass · 4 of 10 console users". Searched too. */
  meta?: string;
  /** Cannot take more: a "Full" warn tag. Still selectable; the step's error says why it fails. */
  full?: boolean;
}

interface Common {
  options: readonly ComboboxOption[];
  /** A "New {thing}" option with a dashed plus tile, always last; it closes before it runs. */
  create?: { label: string; onSelect: () => void };
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  id?: string;
  disabled?: boolean;
  className?: string;
  /** Server search: the list is not filtered locally and `onSearch` receives the query. */
  onSearch?: (query: string) => void;
  /** Shown under the list while a server search runs. */
  loading?: boolean;
  /** Below sm only the icon and chevron show; the name stays in the accessible name. */
  compact?: boolean;
  /** Replaces the field-style trigger, e.g. a small "+ Field" button. Gets the combobox aria props. */
  trigger?: ReactNode;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}

/** One value, closing on pick; or `multiple`, toggling and staying open. */
export type ComboboxProps = Common &
  (
    | { multiple?: false; value?: string | undefined; onValueChange: (value: string) => void }
    | { multiple: true; value: readonly string[]; onValueChange: (value: string[]) => void }
  );

const ROW =
  'flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 text-sm text-fg pointer-coarse:min-h-11 data-[disabled=true]:opacity-50 data-[selected=true]:bg-state-hover-tint data-[selected=true]:text-fg-strong';

function Lines({ label, meta, full }: Pick<ComboboxOption, 'label' | 'meta' | 'full'>) {
  if (!meta && !full) return <span className="min-w-0 truncate">{label}</span>;
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate">{label}</span>
        {full ? (
          <span
            data-full=""
            className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-warning"
          >
            <TriangleAlert aria-hidden className="size-3.5" />
            Full
          </span>
        ) : null}
      </span>
      {meta ? <span className="truncate text-xs text-fg-muted">{meta}</span> : null}
    </span>
  );
}

/**
 * The searchable picker for an open set: organizations, templates, passes, people, zones. An
 * option may carry an icon, a muted meta line and a Full tag. `EntityPicker` builds on it.
 */
export function Combobox(props: ComboboxProps) {
  const {
    options,
    create,
    placeholder = 'Select',
    searchPlaceholder = 'Search',
    emptyText = 'No results',
    id,
    disabled,
    className,
    onSearch,
    loading,
    compact,
    trigger,
    'aria-label': label,
    'aria-describedby': describedBy,
    'aria-invalid': invalid,
  } = props;
  const [open, setOpen] = useState(false);
  const picked: readonly string[] = props.multiple
    ? props.value
    : props.value === undefined
      ? []
      : [props.value];
  // A server search can drop the pick from `options`; the last option seen keeps its label.
  const seen = useRef(new Map<string, ComboboxOption>());
  for (const o of options) if (picked.includes(o.value)) seen.current.set(o.value, o);
  const chosen = picked.flatMap((v) => {
    const o = options.find((x) => x.value === v) ?? seen.current.get(v);
    return o ? [o] : [];
  });
  const single = chosen.length === 1 ? chosen[0] : undefined;
  const shown =
    chosen.length === 0
      ? placeholder
      : chosen.length === 1
        ? (single?.label ?? '')
        : `${chosen.length} selected`;
  const tall = Boolean(single?.meta);

  function select(value: string) {
    if (props.multiple) {
      const set = props.value;
      props.onValueChange(set.includes(value) ? set.filter((v) => v !== value) : [...set, value]);
    } else {
      props.onValueChange(value);
      setOpen(false);
    }
  }

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        // cmdk clears its input on reopen: the server search starts over with it.
        if (next) onSearch?.('');
        setOpen(next);
      }}
    >
      <PopoverPrimitive.Trigger
        asChild={trigger !== undefined}
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        // The accessible name contains the visible value (WCAG 2.5.3).
        aria-label={label ? (trigger !== undefined ? label : `${label}: ${shown}`) : undefined}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        disabled={disabled}
        className={
          trigger !== undefined
            ? className
            : cn(
                CONTROL,
                tall ? 'min-h-9 py-1.5 pointer-coarse:min-h-11' : CONTROL_HEIGHT,
                'flex items-center justify-between gap-2 text-left',
                compact && 'max-sm:gap-1 max-sm:px-2',
                className,
              )
        }
      >
        {trigger !== undefined ? (
          trigger
        ) : (
          <>
            <span className="flex min-w-0 items-center gap-2">
              {single?.icon}
              {single && (single.meta || single.full) && !compact ? (
                <Lines label={single.label} meta={single.meta} full={single.full} />
              ) : (
                <span
                  className={cn(
                    'truncate',
                    chosen.length === 0 && 'text-fg-subtle',
                    compact && 'max-sm:sr-only',
                  )}
                >
                  {shown}
                </span>
              )}
            </span>
            <ChevronDown aria-hidden className="size-4 shrink-0 text-fg-muted" />
          </>
        )}
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          collisionPadding={16}
          aria-label={searchPlaceholder}
          className="wl-pop origin-(--radix-popover-content-transform-origin) z-50 w-(--radix-popover-trigger-width) min-w-56 rounded-md border border-border bg-surface-overlay shadow-elevation-2"
        >
          <Command shouldFilter={!onSearch}>
            <Command.Input
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              onValueChange={onSearch}
              className="h-9 w-full border-b border-border bg-transparent px-3 text-sm text-fg outline-hidden placeholder:text-fg-subtle pointer-coarse:h-11 pointer-coarse:text-[max(16px,1rem)]"
            />
            <Command.List className="max-h-[min(16rem,calc(var(--radix-popover-content-available-height)_-_2.5rem))] overflow-auto overscroll-contain p-1">
              {loading || create ? null : (
                <Command.Empty className="px-3 py-2 text-sm text-fg-muted">
                  {emptyText}
                </Command.Empty>
              )}
              {options.map((o) => {
                const on = picked.includes(o.value);
                return (
                  <Command.Item
                    key={o.value}
                    value={[o.label, o.meta, o.value].filter(Boolean).join(' ')}
                    disabled={o.disabled}
                    // cmdk's aria-selected follows the highlight; the pick is aria-checked.
                    aria-checked={props.multiple ? on : on || undefined}
                    onSelect={() => select(o.value)}
                    className={cn(ROW, o.meta && 'py-1.5')}
                  >
                    <Check
                      aria-hidden
                      className={cn('size-4 shrink-0 text-accent-fg', on ? '' : 'opacity-0')}
                    />
                    {o.icon}
                    <Lines label={o.label} meta={o.meta} full={o.full} />
                  </Command.Item>
                );
              })}
              {/* Mounted throughout, so the change to "Searching" is announced. */}
              <p role="status" className={loading ? 'px-3 py-2 text-sm text-fg-muted' : 'sr-only'}>
                {loading ? 'Searching' : ''}
              </p>
              {create ? (
                <Command.Item
                  value={`__create ${create.label}`}
                  forceMount
                  onSelect={() => {
                    setOpen(false);
                    create.onSelect();
                  }}
                  className={cn(ROW, 'py-1.5')}
                >
                  <span aria-hidden className="size-4 shrink-0" />
                  <span
                    aria-hidden
                    className="flex size-8 shrink-0 items-center justify-center rounded-md border border-dashed border-border-strong text-fg-muted"
                  >
                    <Plus className="size-4" />
                  </span>
                  <span className="truncate">{create.label}</span>
                </Command.Item>
              ) : null}
            </Command.List>
          </Command>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
