import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Command } from 'cmdk';
import type { LucideIcon } from 'lucide-react';
import { Search } from 'lucide-react';
import {
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { ActiveIndicator } from './active-indicator.tsx';
import { Buddy } from './art/buddy.tsx';
import { Kbd } from './kbd.tsx';
import { LessonHost } from './lesson/host.ts';
import { DialogOverlay, restoreOpener, useOpener } from './overlay.tsx';

export interface CommandItem {
  id: string;
  label: string;
  icon?: LucideIcon;
  /** A 12 px colour chip (a pass's background colour). */
  swatch?: string;
  hint?: ReactNode;
  /** Replaces the label's text where it needs marks or a method pill; `label` stays the plain name. */
  content?: ReactNode;
  onSelect: () => void;
  /** ⌘↵ or Ctrl+↵; the footer shows the key only while some item has one. */
  newTab?: () => void;
}

export interface CommandGroup {
  heading: string;
  /** Group glyph from the entity registry (shown in tests and screen-reader order only). */
  icon?: LucideIcon;
  items: readonly CommandItem[];
}

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Already filtered by the caller (cmdk filtering is off, so results never re-sort mid-typing). */
  groups: readonly CommandGroup[];
  query: string;
  onQueryChange: (query: string) => void;
  placeholder?: string;
  /** Rendered when no group has items and the query is not empty. */
  empty?: ReactNode;
  /** The wide layout: a pane beside the list for the selected item (hidden on phones, which get a full-height sheet). */
  preview?: (selectedId: string) => ReactNode;
  /** Above the list, below the input: a warning or a lookup's state. */
  banner?: ReactNode;
  /** Right end of the footer. */
  hint?: ReactNode;
  /** Replaces "No results" in the empty block; null drops the block (the caller says why nothing is listed). */
  emptyLabel?: string | null;
  /** For the input: `spellCheck={false}` where the text may be a secret (browsers can send spellcheck text out). */
  inputAttributes?: Pick<
    InputHTMLAttributes<HTMLInputElement>,
    'spellCheck' | 'autoComplete' | 'autoCorrect' | 'autoCapitalize'
  >;
}

/** Every word must appear in the label or keywords (no fuzzy matching: 'maya' must not find 'API keys'). */
export function matchLabel(label: string, search: string, keywords?: readonly string[]): boolean {
  const hay = `${label} ${(keywords ?? []).join(' ')}`.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

/**
 * The palette's markup classes. The developer search island renders its own index through the same
 * component; its CSS is src/generated/search-kit.css, built from this file.
 */
export const PALETTE_CLASS = {
  item: 'relative flex min-h-9 cursor-pointer items-center gap-2 rounded-sm px-2 text-sm text-fg pointer-coarse:min-h-11 data-[selected=true]:text-fg-strong [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-fg-muted',
  list: 'min-h-0 min-w-0 flex-1 overflow-auto p-1 [&_[cmdk-list-sizer]]:relative',
  group:
    '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-fg-muted',
} as const;

/** A row for any palette group, including the caller's empty-state rows. */
export function PaletteItem({ item, close }: { item: CommandItem; close: () => void }) {
  return (
    <Command.Item
      value={item.id}
      onSelect={() => {
        close();
        item.onSelect();
      }}
      className={PALETTE_CLASS.item}
    >
      {item.icon ? <item.icon aria-hidden /> : null}
      {item.swatch ? (
        <span
          aria-hidden
          style={{ background: item.swatch } as CSSProperties}
          className="size-3 shrink-0 rounded-[3px] border border-border"
        />
      ) : null}
      {item.content ?? <span className="min-w-0 flex-1 truncate">{item.label}</span>}
      {item.hint ? (
        <span className="max-w-[45%] truncate text-xs text-fg-muted">{item.hint}</span>
      ) : null}
    </Command.Item>
  );
}

export function CommandPalette({
  open,
  onOpenChange,
  groups,
  query,
  onQueryChange,
  placeholder = 'Search',
  empty,
  preview,
  banner,
  hint,
  emptyLabel = 'No results',
  inputAttributes,
}: CommandPaletteProps) {
  const close = () => onOpenChange(false);
  const opener = useOpener(open);
  const nothing = groups.every((g) => g.items.length === 0);
  // The first result stays selected as results arrive (server groups land after local ones),
  // until the person moves the selection themselves.
  const ids = groups.flatMap((g) => g.items.map((i) => i.id));
  const first = ids[0] ?? '';
  const resultKey = ids.join('|');
  const [selected, setSelected] = useState(first);
  const items = groups.flatMap((g) => g.items);
  const canNewTab = items.some((i) => i.newTab);
  const moved = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new query resets the person's pick
  useEffect(() => {
    moved.current = false;
  }, [query]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-pick only when the results change
  useEffect(() => {
    if (!moved.current) setSelected(first);
  }, [resultKey]);
  const pane = preview && selected ? preview(selected) : null;
  const list = (
    <Command.List className={PALETTE_CLASS.list}>
      <ActiveIndicator variant="list" />
      {nothing && query.trim() && emptyLabel !== null ? (
        <div
          data-art-host=""
          className="relative mx-2 mt-13 mb-1 rounded-md border border-dashed border-border-strong px-3 pt-4 pb-3 text-center"
        >
          {/* The buddy sits on the empty block and peeks through its lens. */}
          <Buddy size="sm" state="lost" mood="curious" scene="peek" />
          <p className="text-sm text-fg-muted">{emptyLabel}</p>
        </div>
      ) : null}
      {nothing && query.trim() ? empty : null}
      {groups.map((group) =>
        group.items.length === 0 ? null : (
          <Command.Group
            key={group.heading}
            heading={group.heading}
            className={PALETTE_CLASS.group}
          >
            {group.items.map((item) => (
              <PaletteItem key={item.id} item={item} close={close} />
            ))}
          </Command.Group>
        ),
      )}
    </Command.List>
  );
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogOverlay />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onCloseAutoFocus={restoreOpener(opener)}
          className={`wl-dialog fixed top-[12vh] left-1/2 z-50 flex max-h-[76vh] w-[calc(100%-2rem)] -translate-x-1/2 flex-col overflow-hidden rounded-lg border border-border bg-surface-overlay shadow-[var(--wl-edge),var(--pk-elevation-3)] max-sm:top-[calc(env(safe-area-inset-top)+0.75rem)] ${
            preview
              ? 'max-w-[880px] max-sm:top-0 max-sm:left-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:translate-x-0 max-sm:rounded-none max-sm:border-0'
              : 'max-w-xl'
          }`}
        >
          <DialogPrimitive.Title className="sr-only">Command palette</DialogPrimitive.Title>
          <Command
            label={placeholder}
            loop
            shouldFilter={false}
            value={selected}
            onValueChange={setSelected}
            onKeyDown={(e) => {
              if (/^(ArrowUp|ArrowDown|Home|End|PageUp|PageDown)$/.test(e.key))
                moved.current = true;
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                const open = items.find((i) => i.id === selected)?.newTab;
                if (open) {
                  e.preventDefault();
                  open();
                }
              }
            }}
            onPointerMove={() => {
              moved.current = true;
            }}
            className="flex min-h-0 flex-col"
          >
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search aria-hidden className="size-4 text-fg-muted" />
              <Command.Input
                value={query}
                onValueChange={onQueryChange}
                placeholder={placeholder}
                aria-label={placeholder}
                {...inputAttributes}
                className="h-11 w-full bg-transparent text-sm text-fg outline-hidden placeholder:text-fg-subtle pointer-coarse:text-[max(16px,1rem)]"
              />
              {preview ? (
                <DialogPrimitive.Close
                  aria-label="esc, close"
                  className="shrink-0 rounded-sm border border-border px-1.5 py-0.5 text-xs text-fg-muted pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:px-2.5"
                >
                  esc
                </DialogPrimitive.Close>
              ) : null}
            </div>
            {banner}
            {preview ? (
              <div className="flex min-h-[260px] min-w-0 flex-1 overflow-hidden">
                {list}
                {pane ? (
                  <aside
                    aria-label="Preview"
                    className="w-[320px] shrink-0 overflow-auto border-l border-border p-4 max-md:hidden"
                  >
                    {pane}
                  </aside>
                ) : null}
              </div>
            ) : (
              list
            )}
            <div
              aria-hidden
              className="flex items-center gap-4 border-t border-border px-3 py-2 text-xs text-fg-muted max-sm:hidden"
            >
              <span className="flex items-center gap-1">
                <Kbd>↑</Kbd>
                <Kbd>↓</Kbd>
                move
              </span>
              <span className="flex items-center gap-1">
                <Kbd>↵</Kbd>
                open
              </span>
              {canNewTab ? (
                <span className="flex items-center gap-1">
                  <Kbd>⌘</Kbd>
                  <Kbd>↵</Kbd>
                  new tab
                </span>
              ) : (
                <span className="flex items-center gap-1">
                  <Kbd>esc</Kbd>
                  close
                </span>
              )}
              {hint ? <span className="ml-auto">{hint}</span> : null}
            </div>
          </Command>
          <LessonHost />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
