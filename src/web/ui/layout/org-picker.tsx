import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Command } from 'cmdk';
import { Check } from 'lucide-react';
import { Fragment, type ReactNode, useId, useState } from 'react';
import { cn } from '../../lib/cn.ts';
import { PICKER_SEARCH_MIN, PICKER_TRIGGER, PickerFace } from './org-picker-face.tsx';

export interface PickerOption {
  key: string;
  label: string;
  icon: ReactNode;
  meta?: ReactNode;
  current: boolean;
  onSelect: () => void;
}

export interface PickerAction {
  key: string;
  label: string;
  icon: ReactNode;
  destructive?: boolean;
  onSelect: () => void;
}

/** Choices (with a check on the current one) or actions; each group may carry a heading. */
export type PickerGroup =
  | { key: string; heading?: string; options: readonly PickerOption[] }
  | { key: string; heading?: string; actions: readonly PickerAction[] };

const ITEM =
  'flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 text-sm text-fg pointer-coarse:min-h-11 data-[selected=true]:bg-state-hover-tint data-[selected=true]:text-fg-strong';
const GROUP =
  '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-fg-muted';

function Option({ option, close }: { option: PickerOption; close: () => void }) {
  return (
    <Command.Item
      value={`${option.key} ${option.label}`}
      onSelect={() => {
        close();
        option.onSelect();
      }}
      aria-current={option.current ? 'true' : undefined}
      className={ITEM}
    >
      {option.icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{option.label}</span>
        {option.meta}
      </span>
      <Check
        aria-hidden
        className={cn(
          'size-4 shrink-0 text-accent-fg',
          option.current ? 'opacity-100' : 'opacity-0',
        )}
      />
    </Command.Item>
  );
}

function Action({ action, close }: { action: PickerAction; close: () => void }) {
  return (
    <Command.Item
      value={`${action.key} ${action.label}`}
      onSelect={() => {
        close();
        action.onSelect();
      }}
      className={cn(ITEM, action.destructive && 'text-danger data-[selected=true]:text-danger')}
    >
      <span className={cn('[&_svg]:size-4', action.destructive && '[&_svg]:text-danger')}>
        {action.icon}
      </span>
      {action.label}
    </Command.Item>
  );
}

export interface OrgPickerProps {
  /** The trigger's face. */
  icon?: ReactNode;
  name: string | undefined;
  meta?: ReactNode;
  hint?: string;
  label: string;
  groups: readonly PickerGroup[];
  defaultOpen?: boolean;
}

/**
 * The one organization picker: the admin sidebar's scope and the Workbench's context. A trigger
 * with the current choice, a searchable list with a check on the current row, then the surface's
 * own action groups. Search shows from PICKER_SEARCH_MIN choices up; below it the field stays
 * for the keyboard only.
 */
export function OrgPicker({ icon, name, meta, hint, label, groups, defaultOpen }: OrgPickerProps) {
  const [open, setOpen] = useState(defaultOpen ?? false);
  const listId = useId();
  const close = () => setOpen(false);
  const count = groups.reduce((n, g) => n + ('options' in g ? g.options.length : 0), 0);
  const search = count >= PICKER_SEARCH_MIN;
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listId}
        aria-label={`${label}: ${name ?? 'Choose an organization'}`}
        className={PICKER_TRIGGER}
      >
        <PickerFace icon={icon} name={name} meta={meta} hint={hint} />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          collisionPadding={16}
          aria-label="Organizations"
          className="wl-pop origin-(--radix-popover-content-transform-origin) z-50 w-(--radix-popover-trigger-width) min-w-60 rounded-md border border-border bg-surface-overlay shadow-elevation-2"
        >
          <Command>
            <Command.Input
              placeholder="Find an organization"
              aria-label="Find an organization"
              className={
                search
                  ? 'h-9 w-full border-b border-border bg-transparent px-3 text-sm text-fg outline-hidden placeholder:text-fg-subtle pointer-coarse:h-11 pointer-coarse:text-[max(16px,1rem)]'
                  : 'sr-only'
              }
            />
            <Command.List
              id={listId}
              className="max-h-[min(18rem,calc(var(--radix-popover-content-available-height)_-_2.5rem))] overflow-auto overscroll-contain p-1"
            >
              <Command.Empty className="px-3 py-2 text-sm text-fg-muted">No results</Command.Empty>
              {groups.map((g, i) => (
                <Fragment key={g.key}>
                  {i > 0 ? (
                    // A listbox may not hold a separator role; the rule is decoration.
                    <div aria-hidden data-picker-rule className="mx-1 my-1 h-px bg-border" />
                  ) : null}
                  <Command.Group {...(g.heading ? { heading: g.heading } : {})} className={GROUP}>
                    {'options' in g
                      ? g.options.map((o) => <Option key={o.key} option={o} close={close} />)
                      : g.actions.map((a) => <Action key={a.key} action={a} close={close} />)}
                  </Command.Group>
                </Fragment>
              ))}
            </Command.List>
          </Command>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
