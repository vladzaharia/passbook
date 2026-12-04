import { Plus, Search } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useState } from 'react';
import type { EntitlementKey } from '@/shared/contracts/entitlements.ts';
import { optionLines } from '@/shared/entitlement-options.ts';
import {
  type InclusionItem,
  isChanged,
  isOffValue,
  labelOf,
  sourceLabel,
  valueText,
} from '@/web/billing/inclusions/item.ts';
import { GROUP_AREA, rowIconFor } from '@/web/billing/inclusions/row-icons.ts';
import { cn } from '@/web/lib/cn.ts';
import {
  Badge,
  Button,
  CONTROL,
  CONTROL_HEIGHT,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
} from '@/web/ui/index.ts';
import { RowIcon } from '@/web/ui/row-icon.tsx';
import { StateView } from '@/web/ui/state-view.tsx';
import { FEATURE_GROUPS } from '../features/values.ts';

interface Option {
  key: EntitlementKey;
  area: string;
  item: InclusionItem | undefined;
}

const searchText = (o: Option): string =>
  [labelOf(o.key), o.area, o.key, ...(optionLines(o.key) ?? []).map((l) => l.label)]
    .join(' ')
    .toLowerCase();

/**
 * Search over every feature, grouped by area. Each option shows its current value and a source
 * mark when something already changes it. Opens from "Add override"; Up and Down move, Enter picks.
 */
export function OverridePicker({
  items,
  onPick,
  disabled,
}: {
  items: readonly InclusionItem[];
  onPick: (key: EntitlementKey) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const base = useId();
  const byKey = new Map(items.map((i) => [i.key as string, i]));
  const q = query.trim().toLowerCase();
  const grouped = new Set<string>(FEATURE_GROUPS.flatMap((g) => g.keys));
  const unlisted = items.map((i) => i.key).filter((key) => !grouped.has(key));
  const groups = [
    ...FEATURE_GROUPS.map((g) => ({ title: g.title, keys: g.keys })),
    { title: 'Other', keys: unlisted },
  ]
    .map((g) => ({
      title: g.title,
      options: g.keys
        .filter((key) => byKey.has(key))
        .map((key): Option => ({ key, area: g.title, item: byKey.get(key) }))
        .filter((o) => !q || searchText(o).includes(q)),
    }))
    .filter((g) => g.options.length > 0);
  const flat = groups.flatMap((g) => g.options);
  const at = Math.min(active, flat.length - 1);
  const idOf = (key: string) => `${base}-${key}`;
  const activeKey = flat[at]?.key;

  useEffect(() => {
    if (activeKey) document.getElementById(idOf(activeKey))?.scrollIntoView?.({ block: 'nearest' });
  });

  const reset = (next: boolean) => {
    setOpen(next);
    setQuery('');
    setActive(0);
  };
  const pick = (key: EntitlementKey) => {
    reset(false);
    onPick(key);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') setActive(Math.min(at + 1, flat.length - 1));
    else if (e.key === 'ArrowUp') setActive(Math.max(at - 1, 0));
    else if (e.key === 'Enter' && activeKey) pick(activeKey);
    else return;
    e.preventDefault();
  };

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled}>
          <Plus aria-hidden />
          Add override
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Add override"
        footer={
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
            />
            <input
              role="combobox"
              aria-expanded
              aria-controls={`${base}-list`}
              aria-activedescendant={activeKey ? idOf(activeKey) : undefined}
              aria-label="Find a feature"
              placeholder="Find a feature"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKey}
              className={cn(CONTROL, CONTROL_HEIGHT, 'pl-9')}
            />
          </div>
          {flat.length === 0 ? (
            <StateView
              size="inline"
              state="filtered"
              art="wallet"
              title={`No feature matches “${query.trim()}”.`}
              action={
                <Button variant="outline" size="sm" onClick={() => setQuery('')}>
                  Clear search
                </Button>
              }
            />
          ) : (
            <div id={`${base}-list`} role="listbox" aria-label="Features" className="flex flex-col">
              {groups.map((g) => {
                const icon = GROUP_AREA[g.title];
                return (
                  <div key={g.title} data-area={g.title} className="flex flex-col">
                    <div className="flex items-center gap-2 px-2 pt-3 pb-1 text-xs font-semibold tracking-wide text-fg-muted uppercase">
                      {icon ? <RowIcon icon={icon} className="size-4" /> : null}
                      {g.title}
                    </div>
                    {g.options.map((o) => {
                      const rowIcon = rowIconFor(o.key, o.area);
                      const off = o.item ? isOffValue(o.key, o.item.value) : true;
                      return (
                        // biome-ignore lint/a11y/useKeyWithClickEvents: the search field owns the keys (aria-activedescendant)
                        <div
                          key={o.key}
                          id={idOf(o.key)}
                          role="option"
                          tabIndex={-1}
                          aria-selected={o.key === activeKey}
                          onClick={() => pick(o.key)}
                          onMouseMove={() => setActive(flat.indexOf(o))}
                          className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2 text-sm text-fg aria-selected:bg-state-hover-tint aria-selected:text-fg-strong"
                        >
                          <span className="flex size-5 shrink-0 items-center justify-center">
                            {rowIcon ? <RowIcon icon={rowIcon} /> : null}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{labelOf(o.key)}</span>
                          {o.item && isChanged(o.item) ? (
                            <Badge tone="info">
                              {o.item.source === 'override'
                                ? 'Overridden'
                                : sourceLabel(o.item.source)}
                            </Badge>
                          ) : null}
                          <span
                            className={cn(
                              'shrink-0 tabular-nums',
                              off ? 'text-fg-muted' : 'font-semibold text-fg-strong',
                            )}
                          >
                            {valueText(o.key, o.item?.value)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
