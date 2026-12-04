import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Command } from 'cmdk';
import { Check, ChevronDown, Plus, TriangleAlert } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { cn } from '../lib/cn.ts';
import { CONTROL } from './input.tsx';

export interface RichPickerOption {
  value: string;
  label: string;
  /** Muted line under the name, e.g. "Season Pass · 4 of 10 console users". */
  meta?: string;
  /** Icon or avatar, shown in the list and the trigger. */
  icon?: ReactNode;
  /** Cannot take more: a "Full" warn tag. Still selectable; the step's error says why it fails. */
  full?: boolean;
}

interface Common {
  options: readonly RichPickerOption[];
  /** A "New {thing}" option with a dashed plus tile, always last. */
  create?: { label: string; onSelect: () => void };
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  id?: string;
  disabled?: boolean;
  className?: string;
  /** Server search: the list is not filtered locally and `onSearch` receives the query. */
  onSearch?: (query: string) => void;
  loading?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}

export type RichPickerProps = Common &
  (
    | { multiple?: false; value?: string | undefined; onValueChange: (value: string) => void }
    | { multiple: true; value: readonly string[]; onValueChange: (value: string[]) => void }
  );

const ROW =
  'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm text-fg data-[selected=true]:bg-state-hover-tint data-[selected=true]:text-fg-strong';

function Lines({ label, meta, full }: Pick<RichPickerOption, 'label' | 'meta' | 'full'>) {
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
 * The searchable picker for an open set (rule 21): organizations, templates, passes, people,
 * zones. Each option shows an icon, the name and a muted meta line; `multiple` keeps it open.
 */
export function RichPicker(props: RichPickerProps) {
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
  const chosen = options.filter((o) => picked.includes(o.value));
  const single = chosen.length === 1 ? chosen[0] : undefined;
  const shown =
    chosen.length === 0
      ? placeholder
      : chosen.length === 1
        ? (single?.label ?? '')
        : `${chosen.length} selected`;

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
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        // The accessible name contains the visible value (WCAG 2.5.3).
        aria-label={label ? `${label}: ${shown}` : undefined}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        disabled={disabled}
        className={cn(
          CONTROL,
          'flex min-h-9 items-center justify-between gap-2 py-1.5 text-left pointer-coarse:min-h-11',
          className,
        )}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          {single?.icon}
          {single ? (
            <Lines label={single.label} meta={single.meta} full={single.full} />
          ) : (
            <span className={cn('truncate', chosen.length === 0 && 'text-fg-subtle')}>{shown}</span>
          )}
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-fg-muted" />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          collisionPadding={16}
          aria-label={searchPlaceholder}
          className="wl-pop origin-(--radix-popover-content-transform-origin) z-50 w-(--radix-popover-trigger-width) min-w-64 rounded-md border border-border bg-surface-overlay shadow-elevation-2"
        >
          <Command shouldFilter={!onSearch}>
            <Command.Input
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              onValueChange={onSearch}
              className="h-9 w-full border-b border-border bg-transparent px-3 text-sm text-fg outline-hidden placeholder:text-fg-subtle pointer-coarse:h-11 pointer-coarse:text-[max(16px,1rem)]"
            />
            <Command.List
              aria-multiselectable={props.multiple || undefined}
              className="max-h-[min(20rem,calc(var(--radix-popover-content-available-height)_-_2.5rem))] overflow-auto overscroll-contain p-1"
            >
              {loading ? null : (
                <Command.Empty className="px-3 py-2 text-sm text-fg-muted">
                  {emptyText}
                </Command.Empty>
              )}
              {options.map((o) => {
                const on = picked.includes(o.value);
                return (
                  <Command.Item
                    key={o.value}
                    value={`${o.label} ${o.meta ?? ''} ${o.value}`}
                    data-checked={on || undefined}
                    onSelect={() => select(o.value)}
                    className={ROW}
                  >
                    <Check
                      aria-hidden
                      className={cn('size-4 shrink-0 text-accent-fg', on ? '' : 'opacity-0')}
                    />
                    {o.icon}
                    <Lines label={o.label} meta={o.meta} full={o.full} />
                    {on && props.multiple ? <span className="sr-only">, selected</span> : null}
                  </Command.Item>
                );
              })}
              {loading ? (
                <p className="px-3 py-2 text-sm text-fg-muted" role="status">
                  Searching
                </p>
              ) : null}
              {create ? (
                <Command.Item
                  value={`__create ${create.label}`}
                  forceMount
                  onSelect={() => {
                    setOpen(false);
                    create.onSelect();
                  }}
                  className={ROW}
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
